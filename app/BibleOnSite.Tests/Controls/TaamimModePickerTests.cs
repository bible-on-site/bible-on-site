using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using FluentAssertions;

namespace BibleOnSite.Tests.Controls;

[Collection(PreferencesServiceCollection.Name)]
public class TaamimModePickerTests : IDisposable
{
    public void Dispose()
    {
        PreferencesService.ResetForTesting();
        TaamimVariants.Apply(TaamimMode.Meshulav);
    }

    [Fact]
    public void ConstructorAndSelection_SynchronizeThePersistedModeBothWays()
    {
        var service = PreferencesService.CreateForTesting(new InMemoryPreferencesStorage());
        service.Load();
        service.TaamimMode = TaamimMode.Tachton;

        var picker = new TaamimModePicker(service);
        picker.SelectedIndex.Should().Be(1);
        picker.Title.Should().Be("טעמי עשרת הדברות");
        picker.ItemsSource.Cast<string>().Should().Equal("משולב", "טעם תחתון", "טעם עליון");

        picker.SelectedIndex = 2;

        service.TaamimMode.Should().Be(TaamimMode.Elyon);
    }

    [Fact]
    public void PickerUsesTheAppFont()
    {
        var service = PreferencesService.CreateForTesting(new InMemoryPreferencesStorage());

        new TaamimModePicker(service).FontFamily.Should().Be(BrandFonts.RegularFamily);
    }
}
