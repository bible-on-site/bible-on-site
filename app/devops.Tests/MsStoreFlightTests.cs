using System.Text.Json.Nodes;
using Xunit;

public sealed class MsStoreFlightTests
{
    const string FlightId = "7f4d21a0-98f4-4e3f-a3d5-31f3f69f90b4";
    const string FlightName = "v4.1.2-20261207-081500";

    [Fact]
    public void RecoveredFlightMatchesItsIdAndUniqueCreateName()
    {
        var flight = Parse($$"""
            {"FlightId":"{{FlightId}}","friendlyName":"{{FlightName}}","pendingFlightSubmission":null}
            """);

        Assert.True(MsStoreFlight.IsExpectedFlight(flight, FlightId, FlightName));
    }

    [Theory]
    [InlineData("v4.1.2-operator-created", FlightId)]
    [InlineData(FlightName, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")]
    public void DifferentlyOwnedRecoveredFlightIsNotThisRunCreation(string friendlyName, string flightId)
    {
        var flight = Parse($$"""
            {"FlightId":"{{flightId}}","FriendlyName":"{{friendlyName}}"}
            """);

        Assert.False(MsStoreFlight.IsExpectedFlight(flight, FlightId, FlightName));
    }

    [Theory]
    [InlineData($$"""{"FlightId":"{{FlightId}}"}""")]
    [InlineData($$"""{"FriendlyName":"{{FlightName}}"}""")]
    public void RecoveredFlightWithoutIdentityAndNameIsNotThisRunCreation(string json)
    {
        var flight = Parse(json);

        Assert.False(MsStoreFlight.IsExpectedFlight(flight, FlightId, FlightName));
    }

    static JsonObject Parse(string json) => JsonNode.Parse(json)!.AsObject();
}
