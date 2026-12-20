using Serilog;

/// <summary>Bounded retry and cleanup policy for the Microsoft Store publish command.</summary>
internal static class MsStorePublish
{
    internal const int SubmissionReadinessMaxAttempts = 3;

    internal static readonly TimeSpan[] SubmissionReadinessRetryDelays =
    [
        TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(10),
    ];

    internal static int Run(string arguments, string? createdFlightId,
        Func<string, MsStoreCommandResult> runCommand, Func<string, bool> deleteFlight,
        Action<TimeSpan> sleep, ILogger logger)
    {
        MsStoreCommandResult result;
        var attempt = 0;
        while (true)
        {
            attempt++;
            result = runCommand(arguments);
            if (result.ExitCode == 0 || !IsSubmissionReadinessFailure(result.Output)
                || attempt >= SubmissionReadinessMaxAttempts)
            {
                break;
            }

            var delay = SubmissionReadinessRetryDelays[
                Math.Min(attempt - 1, SubmissionReadinessRetryDelays.Length - 1)];
            logger.Warning(
                "Microsoft Store submission retrieval failed before package upload on attempt {Attempt}/{MaxAttempts}; retrying in {DelaySeconds:0}s while Partner Center finishes initializing the flight",
                attempt, SubmissionReadinessMaxAttempts, delay.TotalSeconds);
            sleep(delay);
        }

        if (result.ExitCode != 0 && createdFlightId is not null
            && IsPreUploadFailure(result.Output))
        {
            logger.Warning(
                "Deleting unuploaded flight {FlightId}: publish output never reached submission configuration or package upload, so the flight created by this run must not consume a Partner Center slot",
                createdFlightId);
            if (deleteFlight(createdFlightId))
            {
                logger.Warning("Deleted unuploaded flight {FlightId} after the pre-upload publish failure", createdFlightId);
            }
            else
            {
                logger.Warning("Could not delete unuploaded flight {FlightId}; the pre-upload publish failure remains the deploy error", createdFlightId);
            }
        }

        return result.ExitCode;
    }

    internal static bool IsSubmissionReadinessFailure(string output)
    {
        var clean = AnsiPattern.Replace(output, "");
        return clean.Contains("Error while retrieving submission", StringComparison.OrdinalIgnoreCase)
            && clean.Contains("Could not retrieve submission", StringComparison.OrdinalIgnoreCase)
            && IsPreUploadCleanOutput(clean);
    }

    internal static bool IsPreUploadFailure(string output) =>
        IsPreUploadCleanOutput(AnsiPattern.Replace(output, ""));

    static bool IsPreUploadCleanOutput(string clean) =>
        !SubmissionConfigurationOrUploadMarkers.Any(marker =>
            clean.Contains(marker, StringComparison.OrdinalIgnoreCase));

    // Once publish reached submission configuration or package transfer, a
    // later retrieval failure is no longer the fresh-flight initialization
    // race. Those invocations may hold a partial package or commit and are
    // never retried or deleted by this boundary handler.
    static readonly string[] SubmissionConfigurationOrUploadMarkers =
    [
        "New Submission properly configured",
        "Preparing Bundle",
        "Uploading Bundle",
        "Successfully uploaded the application package",
        "Skipping submission commit",
        "Publishing flight submission",
        "Publishing submission",
        "Submission Status -",
        "Submission commit",
    ];

    static readonly System.Text.RegularExpressions.Regex AnsiPattern =
        new(@"\x1b\[[0-9;]*m");
}
