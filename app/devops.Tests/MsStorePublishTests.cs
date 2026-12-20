using Serilog;
using Xunit;

public sealed class MsStorePublishTests
{
    const string ReadinessFailure =
        "This seems to be a MSIX project.\n" +
        "Retrieving application...\n" +
        "AppId: 9NBLGGH6B55K\n" +
        "Retrieving existing Submission\n" +
        "\u001b[1;38;5;9mError while retrieving submission. Please try again.\u001b[0m\n" +
        "Could not retrieve submission. Please try again.\n";

    [Fact]
    public void SubmissionReadinessFailureRetriesPublishUntilItSucceeds()
    {
        var responses = new Queue<MsStoreCommandResult>([
            new(-1, ReadinessFailure),
            new(-1, ReadinessFailure),
            new(0, "Successfully uploaded the application package."),
        ]);
        var runs = new List<string>();
        var deletes = new List<string>();
        var sleeps = new List<TimeSpan>();
        using var logger = new LoggerConfiguration().CreateLogger();

        var exit = MsStorePublish.Run("publish package.msix", "created-flight",
            arguments =>
            {
                runs.Add(arguments);
                return responses.Dequeue();
            },
            flightId =>
            {
                deletes.Add(flightId);
                return true;
            },
            delay => sleeps.Add(delay), logger);

        Assert.Equal(0, exit);
        Assert.Equal(3, runs.Count);
        Assert.All(runs, arguments => Assert.Equal("publish package.msix", arguments));
        Assert.Equal([TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(10)], sleeps);
        Assert.Empty(deletes);
    }

    [Fact]
    public void PersistentPreUploadReadinessFailureDeletesOnlyTheFlightCreatedByThisRun()
    {
        var runs = 0;
        var deletes = new List<string>();
        var sleeps = new List<TimeSpan>();
        using var logger = new LoggerConfiguration().CreateLogger();

        var exit = MsStorePublish.Run("publish package.msix", "created-flight",
            _ =>
            {
                runs++;
                return new MsStoreCommandResult(-1, ReadinessFailure);
            },
            flightId =>
            {
                deletes.Add(flightId);
                return true;
            },
            delay => sleeps.Add(delay), logger);

        Assert.Equal(-1, exit);
        Assert.Equal(MsStorePublish.SubmissionReadinessMaxAttempts, runs);
        Assert.Equal([TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(10)], sleeps);
        Assert.Equal(["created-flight"], deletes);
    }

    [Fact]
    public void PersistentPreUploadReadinessFailureNeverDeletesAnExplicitFlight()
    {
        var deletes = new List<string>();
        using var logger = new LoggerConfiguration().CreateLogger();

        var exit = MsStorePublish.Run("publish package.msix", null,
            _ => new MsStoreCommandResult(-1, ReadinessFailure),
            flightId =>
            {
                deletes.Add(flightId);
                return true;
            },
            _ => { }, logger);

        Assert.Equal(-1, exit);
        Assert.Empty(deletes);
    }

    [Fact]
    public void PersistentPreUploadReadinessFailureStillFailsWhenCleanupIsRejected()
    {
        var deletes = 0;
        using var logger = new LoggerConfiguration().CreateLogger();

        var exit = MsStorePublish.Run("publish package.msix", "created-flight",
            _ => new MsStoreCommandResult(-1, ReadinessFailure),
            _ =>
            {
                deletes++;
                return false;
            },
            _ => { }, logger);

        Assert.Equal(-1, exit);
        Assert.Equal(1, deletes);
    }

    [Fact]
    public void RetrievalFailureAfterPackageUploadIsNotRetriedOrDeleted()
    {
        var postUploadFailure =
            "New Submission properly configured.\n" +
            "Preparing Bundle...\n" +
            "Successfully uploaded the application package.\n" +
            "Publishing flight submission\n" +
            ReadinessFailure;
        var runs = 0;
        var deletes = 0;
        var sleeps = 0;
        using var logger = new LoggerConfiguration().CreateLogger();

        var exit = MsStorePublish.Run("publish package.msix", "created-flight",
            _ =>
            {
                runs++;
                return new MsStoreCommandResult(-1, postUploadFailure);
            },
            _ =>
            {
                deletes++;
                return true;
            },
            _ => sleeps++, logger);

        Assert.Equal(-1, exit);
        Assert.Equal(1, runs);
        Assert.Equal(0, sleeps);
        Assert.Equal(0, deletes);
    }

    [Fact]
    public void NonReadinessFailureBeforeUploadIsNotRetriedButStillDeletesTheCreatedFlight()
    {
        var runs = 0;
        var deletes = new List<string>();
        var sleeps = 0;
        using var logger = new LoggerConfiguration().CreateLogger();

        var exit = MsStorePublish.Run("publish package.msix", "created-flight",
            _ =>
            {
                runs++;
                return new MsStoreCommandResult(-1, "Partner Center rejected the package.");
            },
            flightId =>
            {
                deletes.Add(flightId);
                return true;
            },
            _ => sleeps++, logger);

        Assert.Equal(-1, exit);
        Assert.Equal(1, runs);
        Assert.Equal(0, sleeps);
        Assert.Equal(["created-flight"], deletes);
    }

    [Fact]
    public void OtherPublishFailureAfterSubmissionConfigurationIsNotRetriedOrDeleted()
    {
        var runs = 0;
        var deletes = 0;
        using var logger = new LoggerConfiguration().CreateLogger();

        var exit = MsStorePublish.Run("publish package.msix", "created-flight",
            _ =>
            {
                runs++;
                return new MsStoreCommandResult(-1,
                    "New Submission properly configured.\nPartner Center rejected the package.");
            },
            _ =>
            {
                deletes++;
                return true;
            },
            _ => { }, logger);

        Assert.Equal(-1, exit);
        Assert.Equal(1, runs);
        Assert.Equal(0, deletes);
    }

    [Theory]
    [InlineData("Error while retrieving submission. Please try again.")]
    [InlineData("Could not retrieve submission. Please try again.")]
    [InlineData("unrelated failure")]
    public void IncompleteFailureOutputIsNotTheReadinessBoundary(string output) =>
        Assert.False(MsStorePublish.IsSubmissionReadinessFailure(output));

    [Fact]
    public void ExactObservedReadinessFailureIsDetectedThroughAnsiDecorations() =>
        Assert.True(MsStorePublish.IsSubmissionReadinessFailure(ReadinessFailure));

    [Fact]
    public void UploadProgressEvidenceRulesOutThePreUploadBoundary() =>
        Assert.False(MsStorePublish.IsSubmissionReadinessFailure(
            "Preparing Bundle...\n" + ReadinessFailure));
}
