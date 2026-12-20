using Nuke.Common.Tooling;
using Serilog;
using Serilog.Events;

internal sealed record MsStoreCommandResult(int ExitCode, string Output);

/// <summary>Report CLI status lines by command outcome, including success messages on stderr.</summary>
internal static class MsStoreCommand
{
    public static int Run(string executable, string arguments, ILogger logger) =>
        RunCaptured(executable, arguments, logger).ExitCode;

    public static MsStoreCommandResult RunCaptured(string executable, string arguments, ILogger logger)
    {
        // msstore writes ordinary delete progress to stderr. NUKE's default
        // stderr logger turns even a successful delete into GitHub error annotations.
        var process = ProcessTasks.StartProcess(executable, arguments,
            logOutput: false, logInvocation: true);
        process.WaitForExit();
        var level = process.ExitCode == 0 ? LogEventLevel.Information : LogEventLevel.Warning;
        var lines = process.Output.Select(line => line.Text).ToArray();
        foreach (var line in lines)
        {
            logger.Write(level, "{MsStoreOutput:l}", line);
        }
        return new MsStoreCommandResult(process.ExitCode, string.Join("\n", lines));
    }
}
