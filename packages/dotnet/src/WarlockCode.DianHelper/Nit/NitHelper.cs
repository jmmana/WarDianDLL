using System.Text.RegularExpressions;

namespace WarlockCode.DianHelper.Nit;

public enum NitFormat { DigitsOnly, WithDvHyphen, WithDvCompact, ThousandsFormatted }

public sealed class NitValidationResult
{
    public bool IsValid => ErrorCode is null;
    public string? CleanNit { get; internal set; }
    public int? ExpectedDv { get; internal set; }
    public int? ProvidedDv { get; internal set; }
    public string? Formatted { get; internal set; }
    public string? ErrorCode { get; internal set; }
    public string? ErrorMessage { get; internal set; }
}

public static class NitHelper
{
    private static readonly int[] Weights = { 3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71 };
    private const string InvalidNit = "Expected 1–15 digits and an optional hyphen followed by one digit.";

    private static Match MatchNit(string nit) =>
        Regex.Match(Regex.Replace(nit, @"[. \t\r\n]", ""), @"\A([0-9]{1,15})(?:-([0-9]))?\z");

    public static int CalculateVerificationDigit(string nit)
    {
        if (!Regex.IsMatch(nit, @"\A[0-9]{1,15}\z"))
            throw new ArgumentException("Expected 1–15 ASCII digits.", nameof(nit));
        var sum = 0;
        for (var position = 0; position < nit.Length; position++)
            sum += (nit[nit.Length - position - 1] - '0') * Weights[position];
        var remainder = sum % 11;
        return remainder < 2 ? remainder : 11 - remainder;
    }

    public static NitValidationResult ValidateNit(string nit, int? dv = null)
    {
        var match = MatchNit(nit);
        if (!match.Success)
            return new NitValidationResult { ErrorCode = "invalid_nit", ErrorMessage = InvalidNit };

        var digits = match.Groups[1].Value;
        int? embedded = match.Groups[2].Success ? match.Groups[2].Value[0] - '0' : null;
        var expected = CalculateVerificationDigit(digits);
        var result = new NitValidationResult {
            CleanNit = digits, ExpectedDv = expected, ProvidedDv = dv ?? embedded,
            Formatted = digits + "-" + expected
        };
        if (dv is < 0 or > 9)
        {
            result.ProvidedDv = null;
            result.ErrorCode = "invalid_dv";
            result.ErrorMessage = "Expected one digit.";
        }
        else if ((embedded.HasValue && embedded != result.ProvidedDv) ||
            (result.ProvidedDv.HasValue && result.ProvidedDv != expected))
        {
            result.ErrorCode = "dv_mismatch";
            result.ErrorMessage = "The provided verification digit does not match.";
        }
        return result;
    }

    public static string NormalizeNit(string nit, NitFormat format = NitFormat.DigitsOnly)
    {
        var match = MatchNit(nit);
        if (!match.Success) throw new ArgumentException(InvalidNit, nameof(nit));
        var digits = match.Groups[1].Value;
        if (format == NitFormat.DigitsOnly) return digits;
        var dv = CalculateVerificationDigit(digits);
        return format switch {
            NitFormat.WithDvHyphen => digits + "-" + dv,
            NitFormat.WithDvCompact => digits + dv,
            NitFormat.ThousandsFormatted => Regex.Replace(digits, @"\B(?=(?:[0-9]{3})+\z)", ".") + "-" + dv,
            _ => throw new ArgumentOutOfRangeException(nameof(format))
        };
    }
}
