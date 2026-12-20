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
		fixture.MoveWindowAsideForNativeInput();
		fixture.RaiseWindowInZOrder().Should().BeTrue("the real-input scenario starts with the app above unrelated desktop windows");
		await fixture.OpenChapterFromHomeAsync("בראשית 1", "בראשית א");
		(await fixture.WaitForRealizedPasukAsync()).Should().NotBeNull();

		var textButton = await fixture.WaitForVisibleAsync("TextButton", TimeSpan.FromSeconds(10));
		textButton.Should().NotBeNull();
		fixture.TryInjectedActivationClick(textButton!).Should().BeTrue("the picker opening click is delivered to the app window");
		(await fixture.WaitForVisibleAsync("PerekPickerConfirm", TimeSpan.FromSeconds(10))).Should().NotBeNull();

		await SelectNamedItemAsync("PickerGroupItem", "נביאים");
		await SelectNamedItemAsync("PickerSeferItem", "ירמיהו");
		// The compatibility list handler materializes distant rows only near the viewport.
		await ScrollListToEndAsync("PerekPickerPerekList");
		await SelectNamedItemAsync("PickerPerekItem", "נב");

		var confirm = await fixture.WaitForVisibleAsync("PerekPickerConfirm", TimeSpan.FromSeconds(10));
		confirm.Should().NotBeNull();
		fixture.TryInjectedActivationClick(confirm!).Should().BeTrue("the picker confirmation click is delivered to the app window");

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

	private async Task ScrollListToEndAsync(string automationId)
	{
		var list = await fixture.WaitForVisibleAsync(automationId, TimeSpan.FromSeconds(10));
		list.Should().NotBeNull();
		if (!list!.Patterns.Scroll.TryGetPattern(out var scroll) || scroll is null || !scroll.VerticallyScrollable.Value)
		{
			return;
		}
		scroll.SetScrollPercent(-1, 100);
	}

	private async Task SelectNamedItemAsync(string automationId, string name)
	{
		var element = await FindNamedItemAsync(automationId, name, visibleOnly: false);
		element.Should().NotBeNull($"{automationId} shows {name}");

		if (element!.IsOffscreen)
		{
			TryRealizeOrScrollIntoView(element).Should().BeTrue(
				$"{automationId} exposes virtualization or scroll-into-view for {name}");
			element = await FindNamedItemAsync(automationId, name, visibleOnly: true);
			element.Should().NotBeNull($"{automationId} realizes {name} inside the picker viewport");
		}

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

	private async Task<AutomationElement?> FindNamedItemAsync(string automationId, string name, bool visibleOnly) =>
		await fixture.WaitForElementAsync(window => window
			.FindAllDescendants(fixture.CF.ByAutomationId(automationId).And(fixture.CF.ByName(name)))
			.FirstOrDefault(item => !visibleOnly || !item.IsOffscreen), TimeSpan.FromSeconds(10));

	private static bool TryRealizeOrScrollIntoView(AutomationElement element)
	{
		var realized = false;
		for (AutomationElement? node = element; node is not null; node = node.Parent)
		{
			if (node.Patterns.VirtualizedItem.TryGetPattern(out var virtualizedItem))
			{
				virtualizedItem.Realize();
				realized = true;
				break;
			}
		}
		for (AutomationElement? node = element; node is not null; node = node.Parent)
		{
			if (node.Patterns.ScrollItem.TryGetPattern(out var scrollItem))
			{
				scrollItem.ScrollIntoView();
				return true;
			}
		}
		return realized;
	}
}
