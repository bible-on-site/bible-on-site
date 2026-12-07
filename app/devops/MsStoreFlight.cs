using System.Text.Json.Nodes;

/// <summary>Ownership checks for a Microsoft Store flight recovered after a lost create response.</summary>
internal static class MsStoreFlight
{
    internal static bool IsExpectedFlight(JsonObject flight, string flightId, string friendlyName) =>
        string.Equals(Property(flight, "flightId")?.GetValue<string>(), flightId, StringComparison.OrdinalIgnoreCase)
        && string.Equals(Property(flight, "friendlyName")?.GetValue<string>(), friendlyName, StringComparison.Ordinal);

    static JsonNode? Property(JsonObject value, string name) =>
        value.FirstOrDefault(property =>
            string.Equals(property.Key, name, StringComparison.OrdinalIgnoreCase)).Value;
}
