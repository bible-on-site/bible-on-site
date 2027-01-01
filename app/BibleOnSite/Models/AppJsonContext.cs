using System.Text.Json.Serialization;
using BibleOnSite.Helpers;
using BibleOnSite.Services;

namespace BibleOnSite.Models;

// Native release builds cannot rely on reflection to read persisted app data.
[JsonSourceGenerationOptions(PropertyNameCaseInsensitive = true)]
[JsonSerializable(typeof(Dictionary<int, string>), TypeInfoPropertyName = "IntStringDictionary")]
[JsonSerializable(typeof(int[]), TypeInfoPropertyName = "BookmarkedPerakim")]
[JsonSerializable(typeof(List<string>), TypeInfoPropertyName = "RecentSearches")]
[JsonSerializable(typeof(Dictionary<string, string>), TypeInfoPropertyName = "SeferNames")]
[JsonSerializable(typeof(Dictionary<string, PreferenceStamp>), TypeInfoPropertyName = "PreferenceStamps")]
[JsonSerializable(typeof(TaamimVariants.TaamimMapping), TypeInfoPropertyName = "TaamimMapping")]
[JsonSerializable(typeof(NiqqudReading.Edition), TypeInfoPropertyName = "NiqqudEdition")]
#pragma warning disable S2333 // System.Text.Json source generation supplies this partial implementation.
internal partial class AppJsonContext : JsonSerializerContext;
#pragma warning restore S2333
