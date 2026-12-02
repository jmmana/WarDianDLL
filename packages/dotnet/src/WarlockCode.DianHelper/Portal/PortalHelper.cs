#nullable enable
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using WarlockCode.DianHelper.Core;
using WarlockCode.DianHelper.Nit;
using WarlockCode.DianHelper.Xml;

namespace WarlockCode.DianHelper.Portal;

public enum RutStatus
{
    Activo,
    Suspendido,
    Cancelado,
    NoInscrito
}

public sealed class PortalTransportRequest
{
    public string Method { get; set; } = "GET";
    public string Url { get; set; } = "";
    public Dictionary<string, string> Headers { get; set; } = new Dictionary<string, string>();
    public string? BodyJson { get; set; }
}

public sealed class PortalTransportResponse
{
    public int Status { get; set; }
    public Dictionary<string, string> Headers { get; set; } = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    public string Body { get; set; } = "{}";
}

public interface IPortalTransport
{
    Task<PortalTransportResponse> SendAsync(PortalTransportRequest request);
}

public sealed class PortalOptions
{
    public string SecretKey { get; set; } = "";
    public IPortalTransport Transport { get; set; } = null!;
    public int TtlSeconds { get; set; } = 300;
    public int MaxDownloadBytes { get; set; } = 10 * 1024 * 1024;
    public string UserAgent { get; set; } = "WarDianDLL/0.1.0 (+https://github.com/jmmana/WarDianDLL)";
    public Func<DateTimeOffset> Now { get; set; } = () => DateTimeOffset.UtcNow;
}

public sealed class CufeLookupResult
{
    public bool IsValid { get; set; }
    public string Cufe { get; set; } = "";
    public string? DocumentStatus { get; set; }
    public string? ErrorCode { get; set; }
    public string? ErrorMessage { get; set; }
}

public sealed class RutStatusLookupResult
{
    public bool IsValid { get; set; }
    public string Nit { get; set; } = "";
    public RutStatus? Status { get; set; }
    public string? BusinessName { get; set; }
    public string? ErrorCode { get; set; }
    public string? ErrorMessage { get; set; }
}

public sealed class PublicDownloadResult
{
    public bool IsValid { get; set; }
    public string Cufe { get; set; } = "";
    public string? ContentType { get; set; }
    public DianDocument? Document { get; set; }
    public byte[]? RawBytes { get; set; }
    public string? ErrorCode { get; set; }
    public string? ErrorMessage { get; set; }
}

public static class PortalHelper
{
    private sealed class SessionData
    {
        public string Kind { get; set; } = "";
        public string Target { get; set; } = "";
        public string ExpiresAt { get; set; } = "";
    }

    private static (byte[] encKey, byte[] macKey) DeriveKeys(string secretKey)
    {
        if (string.IsNullOrWhiteSpace(secretKey) || secretKey.Length < 8)
            throw new DianException(DianErrorCodes.InvalidInput, "Caller-supplied SecretKey (min 8 chars) is required.");
        using var sha = SHA512.Create();
        var full = sha.ComputeHash(Encoding.UTF8.GetBytes(secretKey));
        var enc = new byte[32];
        var mac = new byte[32];
        Buffer.BlockCopy(full, 0, enc, 0, 32);
        Buffer.BlockCopy(full, 32, mac, 0, 32);
        return (enc, mac);
    }

    private static string ProtectSession(SessionData data, string secretKey)
    {
        var (encKey, macKey) = DeriveKeys(secretKey);
        var json = JsonSerializer.SerializeToUtf8Bytes(data);
        using var aes = Aes.Create();
        aes.Key = encKey;
        aes.GenerateIV();
        byte[] cipher;
        using (var enc = aes.CreateEncryptor())
        {
            cipher = enc.TransformFinalBlock(json, 0, json.Length);
        }
        var combined = new byte[aes.IV.Length + cipher.Length];
        Buffer.BlockCopy(aes.IV, 0, combined, 0, aes.IV.Length);
        Buffer.BlockCopy(cipher, 0, combined, aes.IV.Length, cipher.Length);
        using var hmac = new HMACSHA256(macKey);
        var tag = hmac.ComputeHash(combined);
        var output = new byte[tag.Length + combined.Length];
        Buffer.BlockCopy(tag, 0, output, 0, tag.Length);
        Buffer.BlockCopy(combined, 0, output, tag.Length, combined.Length);
        return Convert.ToBase64String(output).Replace('+', '-').Replace('/', '_').TrimEnd('=');
    }

    private static SessionData UnprotectSession(string token, string secretKey, DateTimeOffset now)
    {
        try
        {
            var (encKey, macKey) = DeriveKeys(secretKey);
            var padded = token.Replace('-', '+').Replace('_', '/');
            switch (padded.Length % 4)
            {
                case 2: padded += "=="; break;
                case 3: padded += "="; break;
            }
            var raw = Convert.FromBase64String(padded);
            if (raw.Length < 49) throw new DianException(DianErrorCodes.SessionExpired, "Invalid sessionToken.");
            var tag = new byte[32];
            var combined = new byte[raw.Length - 32];
            Buffer.BlockCopy(raw, 0, tag, 0, 32);
            Buffer.BlockCopy(raw, 32, combined, 0, combined.Length);
            using var hmac = new HMACSHA256(macKey);
            var expected = hmac.ComputeHash(combined);
            var diff = 0;
            for (var i = 0; i < 32; i++) diff |= tag[i] ^ expected[i];
            if (diff != 0) throw new DianException(DianErrorCodes.SessionExpired, "Tampered sessionToken.");

            var iv = new byte[16];
            var cipher = new byte[combined.Length - 16];
            Buffer.BlockCopy(combined, 0, iv, 0, 16);
            Buffer.BlockCopy(combined, 16, cipher, 0, cipher.Length);
            using var aes = Aes.Create();
            aes.Key = encKey;
            aes.IV = iv;
            byte[] plain;
            using (var dec = aes.CreateDecryptor())
            {
                plain = dec.TransformFinalBlock(cipher, 0, cipher.Length);
            }
            var parsed = JsonSerializer.Deserialize<SessionData>(plain)!;
            if (!DateTimeOffset.TryParse(parsed.ExpiresAt, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var exp) || exp <= now)
                throw new DianException(DianErrorCodes.SessionExpired, "Session expired.");
            return parsed;
        }
        catch (DianException) { throw; }
        catch { throw new DianException(DianErrorCodes.SessionExpired, "Invalid sessionToken."); }
    }

    public static async Task<CaptchaChallenge> StartCufeLookup(string cufe, PortalOptions options)
    {
        var clean = (cufe ?? "").Trim();
        if (!Regex.IsMatch(clean, @"\A[0-9a-fA-F]{96}\z"))
            throw new DianException(DianErrorCodes.InvalidInput, "CUFE must be 96 hex chars.");

        var resp = await options.Transport.SendAsync(new PortalTransportRequest
        {
            Method = "GET",
            Url = "https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=" + Uri.EscapeDataString(clean),
            Headers = { ["User-Agent"] = options.UserAgent }
        });
        if (resp.Status >= 500) throw new DianException(DianErrorCodes.PortalUnavailable, "Portal unavailable.");
        var exp = options.Now().AddSeconds(options.TtlSeconds).ToString("o", CultureInfo.InvariantCulture);
        using var doc = JsonDocument.Parse(resp.Body);
        return new CaptchaChallenge
        {
            SessionToken = ProtectSession(new SessionData { Kind = "cufe", Target = clean.ToLowerInvariant(), ExpiresAt = exp }, options.SecretKey),
            CaptchaRequired = !doc.RootElement.TryGetProperty("captchaRequired", out var cr) || cr.GetBoolean(),
            ImageBase64 = doc.RootElement.TryGetProperty("imageBase64", out var img) ? img.GetString() : null,
            MimeType = doc.RootElement.TryGetProperty("mimeType", out var mt) ? mt.GetString() : "image/png",
            ExpiresAt = exp
        };
    }

    public static async Task<CufeLookupResult> CompleteCufeLookup(string sessionToken, string captchaText, PortalOptions options)
    {
        SessionData session;
        try { session = UnprotectSession(sessionToken, options.SecretKey, options.Now()); }
        catch (DianException ex) { return new CufeLookupResult { IsValid = false, ErrorCode = ex.ErrorCode, ErrorMessage = ex.Message }; }

        if (session.Kind != "cufe")
            return new CufeLookupResult { IsValid = false, ErrorCode = DianErrorCodes.SessionExpired, ErrorMessage = "Token kind mismatch." };

        var resp = await options.Transport.SendAsync(new PortalTransportRequest
        {
            Method = "POST",
            Url = "https://catalogo-vpfe.dian.gov.co/document/searchqr",
            Headers = { ["User-Agent"] = options.UserAgent },
            BodyJson = JsonSerializer.Serialize(new { documentkey = session.Target, captchaText })
        });
        if (resp.Status == 400) return new CufeLookupResult { IsValid = false, Cufe = session.Target, ErrorCode = DianErrorCodes.CaptchaRejected };
        if (resp.Status == 404) return new CufeLookupResult { IsValid = false, Cufe = session.Target, ErrorCode = DianErrorCodes.DocumentNotFound };
        if (resp.Status >= 500) return new CufeLookupResult { IsValid = false, Cufe = session.Target, ErrorCode = DianErrorCodes.PortalUnavailable };

        using var doc = JsonDocument.Parse(resp.Body);
        if (doc.RootElement.TryGetProperty("found", out var found) && !found.GetBoolean())
            return new CufeLookupResult { IsValid = false, Cufe = session.Target, ErrorCode = DianErrorCodes.DocumentNotFound };

        return new CufeLookupResult
        {
            IsValid = true,
            Cufe = session.Target,
            DocumentStatus = doc.RootElement.TryGetProperty("documentStatus", out var ds) ? ds.GetString() : "Validado"
        };
    }

    public static async Task<CaptchaChallenge> StartRutStatusLookup(string nit, PortalOptions options)
    {
        var check = NitHelper.ValidateNit(nit);
        if (!check.IsValid || check.CleanNit == null)
            throw new DianException(check.ErrorCode ?? DianErrorCodes.InvalidNit, check.ErrorMessage ?? "Invalid NIT.");

        var resp = await options.Transport.SendAsync(new PortalTransportRequest
        {
            Method = "GET",
            Url = "https://muisca.dian.gov.co/WebRutMuisca/DefConsultaEstadoRUT.faces",
            Headers = { ["User-Agent"] = options.UserAgent }
        });
        if (resp.Status >= 500) throw new DianException(DianErrorCodes.PortalUnavailable, "RUT portal unavailable.");
        var exp = options.Now().AddSeconds(options.TtlSeconds).ToString("o", CultureInfo.InvariantCulture);
        return new CaptchaChallenge
        {
            SessionToken = ProtectSession(new SessionData { Kind = "rut", Target = check.CleanNit, ExpiresAt = exp }, options.SecretKey),
            CaptchaRequired = true,
            MimeType = "image/png",
            ExpiresAt = exp
        };
    }

    public static async Task<RutStatusLookupResult> CompleteRutStatusLookup(string sessionToken, string captchaText, PortalOptions options)
    {
        SessionData session;
        try { session = UnprotectSession(sessionToken, options.SecretKey, options.Now()); }
        catch (DianException ex) { return new RutStatusLookupResult { IsValid = false, ErrorCode = ex.ErrorCode, ErrorMessage = ex.Message }; }

        if (session.Kind != "rut")
            return new RutStatusLookupResult { IsValid = false, ErrorCode = DianErrorCodes.SessionExpired, ErrorMessage = "Token kind mismatch." };

        var resp = await options.Transport.SendAsync(new PortalTransportRequest
        {
            Method = "POST",
            Url = "https://muisca.dian.gov.co/WebRutMuisca/DefConsultaEstadoRUT.faces",
            Headers = { ["User-Agent"] = options.UserAgent },
            BodyJson = JsonSerializer.Serialize(new { nit = session.Target, captchaText })
        });
        if (resp.Status == 400) return new RutStatusLookupResult { IsValid = false, Nit = session.Target, ErrorCode = DianErrorCodes.CaptchaRejected };
        if (resp.Status >= 500) return new RutStatusLookupResult { IsValid = false, Nit = session.Target, ErrorCode = DianErrorCodes.PortalUnavailable };

        using var doc = JsonDocument.Parse(resp.Body);
        var statusStr = doc.RootElement.TryGetProperty("status", out var st) ? st.GetString() : "NO INSCRITO";
        var status = statusStr switch
        {
            "ACTIVO" => RutStatus.Activo,
            "SUSPENDIDO" => RutStatus.Suspendido,
            "CANCELADO" => RutStatus.Cancelado,
            _ => RutStatus.NoInscrito
        };
        return new RutStatusLookupResult
        {
            IsValid = true,
            Nit = session.Target,
            Status = status,
            BusinessName = doc.RootElement.TryGetProperty("businessName", out var bn) ? bn.GetString() : null
        };
    }

    public static async Task<PublicDownloadResult> DownloadPublicXmlOrPdfByCufe(string sessionToken, string cufe, PortalOptions options)
    {
        var clean = (cufe ?? "").Trim().ToLowerInvariant();
        SessionData session;
        try { session = UnprotectSession(sessionToken, options.SecretKey, options.Now()); }
        catch (DianException ex) { return new PublicDownloadResult { IsValid = false, Cufe = clean, ErrorCode = ex.ErrorCode, ErrorMessage = ex.Message }; }

        if (session.Kind != "cufe" || session.Target != clean)
            return new PublicDownloadResult { IsValid = false, Cufe = clean, ErrorCode = DianErrorCodes.SessionExpired, ErrorMessage = "Token not bound to CUFE." };

        var resp = await options.Transport.SendAsync(new PortalTransportRequest
        {
            Method = "GET",
            Url = "https://catalogo-vpfe.dian.gov.co/Document/DownloadXml?trackId=" + Uri.EscapeDataString(clean),
            Headers = { ["User-Agent"] = options.UserAgent }
        });
        if (resp.Status == 404) return new PublicDownloadResult { IsValid = false, Cufe = clean, ErrorCode = DianErrorCodes.DocumentNotFound };
        if (resp.Status >= 500) return new PublicDownloadResult { IsValid = false, Cufe = clean, ErrorCode = DianErrorCodes.PortalUnavailable };

        var ct = (resp.Headers.TryGetValue("content-type", out var rawCt) ? rawCt : "").Split(';')[0].Trim().ToLowerInvariant();
        if (ct != "application/xml" && ct != "text/xml" && ct != "application/pdf")
            return new PublicDownloadResult { IsValid = false, Cufe = clean, ContentType = ct, ErrorCode = DianErrorCodes.PortalUnavailable };

        var rawBytes = Encoding.UTF8.GetBytes(resp.Body);
        if (rawBytes.Length > options.MaxDownloadBytes)
            return new PublicDownloadResult { IsValid = false, Cufe = clean, ContentType = ct, ErrorCode = DianErrorCodes.InvalidXml };

        if (ct == "application/pdf")
            return new PublicDownloadResult { IsValid = true, Cufe = clean, ContentType = ct, RawBytes = rawBytes };

        return new PublicDownloadResult
        {
            IsValid = true,
            Cufe = clean,
            ContentType = ct,
            Document = DianXmlHelper.ParseDianXml(resp.Body),
            RawBytes = rawBytes
        };
    }
}
