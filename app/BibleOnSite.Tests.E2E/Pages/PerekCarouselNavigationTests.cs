using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>
/// Windows carousel navigation regression coverage: a distant picker target is
/// outside the realized virtualization window, so the rows must prove that the
/// logical title and physical carousel item landed on the same perek (#2766).
/// </summary>
[Collection("Offline reader")]
public sealed class PerekCarouselNavigationTests(OfflineReaderFixture fixture)
{
	[Fact]
	public async Task PickerJumpToDistantPerek_RealizesTargetRowsAtStart()
	{
		await fixture.OpenChapterFromHomeAsync("בראשית 1", "בראשית א");
		(await fixture.WaitForRealizedPasukAsync()).Should().NotBeNull();

		var textButton = await fixture.WaitForVisibleAsync("TextButton", TimeSpan.FromSeconds(10));
		textButton.Should().NotBeNull();
		fixture.Click(textButton!);
		(await fixture.WaitForVisibleAsync("PerekPickerConfirm", TimeSpan.FromSeconds(10))).Should().NotBeNull();

		await SelectNamedItemAsync("PickerGroupItem", "נביאים");
		await SelectNamedItemAsync("PickerSeferItem", "ירמיהו");

		var perekList = await fixture.WaitForVisibleAsync("PerekPickerPerekList", TimeSpan.FromSeconds(10));
		perekList.Should().NotBeNull();
		if (perekList!.Patterns.Scroll.TryGetPattern(out var scroll))
		{
			scroll.SetScrollPercent(-1, 100);
		}
		await SelectNamedItemAsync("PickerPerekItem", "נב");

		var confirm = await fixture.WaitForVisibleAsync("PerekPickerConfirm", TimeSpan.FromSeconds(10));
		confirm.Should().NotBeNull();
		fixture.Click(confirm!);

		var target = await fixture.WaitForElementAsync(window => window
			.FindAllDescendants(fixture.CF.ByAutomationId("PerekSource").And(fixture.CF.ByName("ירמיהו נב")))
			.FirstOrDefault(element => !element.IsOffscreen), TimeSpan.FromSeconds(10));
		target.Should().NotBeNull("the picker navigation reaches Jeremiah 52");

		var first = await fixture.WaitForElementAsync(window => window
			.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
			.Where(element => !string.IsNullOrWhiteSpace(element.Name) && fixture.HasCenterInsideWindow(element))
			.OrderBy(element => element.BoundingRectangle.Top)
			.FirstOrDefault(), TimeSpan.FromSeconds(10));
		first.Should().NotBeNull("the far target realizes pasuk rows");
		first!.Name.Should().StartWith("א בֶּן־", "the visible rows belong to Jeremiah 52 rather than the previous chapter");
	}

	private async Task SelectNamedItemAsync(string automationId, string name)
	{
		var element = await fixture.WaitForElementAsync(window => window
			.FindAllDescendants(fixture.CF.ByAutomationId(automationId).And(fixture.CF.ByName(name)))
			.FirstOrDefault(item => !item.IsOffscreen), TimeSpan.FromSeconds(10));
		element.Should().NotBeNull($"{automationId} shows {name}");
		for (AutomationElement? node = element; node is not null; node = node.Parent)
		{
			if (node.Patterns.SelectionItem.TryGetPattern(out var selection))
			{
				selection.Select();
				return;
			}
		}
		throw new InvalidOperationException($"{name} has no SelectionItem container");
	}
}
