using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.WindowsAPI;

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
	public async Task DesktopToolbar_PreviousNextAndFullscreenUseRealPointerActivation()
	{
		await fixture.OpenChapterFromHomeAsync("בראשית 10", "בראשית י");
		(await fixture.WaitForRealizedPasukAsync("בראשית י")).Should().NotBeNull();
		await fixture.ResizeLogicalAsync(1000, 840);
		fixture.MoveWindowAsideForNativeInput();
		fixture.RaiseWindowInZOrder().Should().BeTrue("the real-input scenario starts with the app above unrelated desktop windows");

		var next = await WaitForOnscreenAsync("NextUnitToolbarButton");
		var previous = await WaitForOnscreenAsync("PreviousUnitToolbarButton");
		next.Name.Should().Be("היחידה הבאה", "Narrator needs a real control name rather than the chevron glyph");
		previous.Name.Should().Be("היחידה הקודמת", "Narrator needs a real control name rather than the chevron glyph");
		next.BoundingRectangle.Left.Should().BeLessThan(previous.BoundingRectangle.Left,
			"forward Hebrew reading navigation points toward the physical left while previous points right");
		fixture.TryInjectedActivationClick(next).Should().BeTrue("the next-unit click is delivered to the app window");
		(await WaitForSourceAsync("בראשית יא", TimeSpan.FromSeconds(10))).Should().BeTrue(
			"the visible desktop next action steps the reader forward");

		previous = await WaitForOnscreenAsync("PreviousUnitToolbarButton");
		fixture.TryInjectedActivationClick(previous).Should().BeTrue("the previous-unit click is delivered to the app window");
		(await WaitForSourceAsync("בראשית י", TimeSpan.FromSeconds(10))).Should().BeTrue(
			"the visible desktop previous action returns to the original perek");

		(await FocusControlWithKeyboardAsync("NextUnitToolbarButton")).Should().BeTrue(
			"the desktop next-unit action is reachable through keyboard tab navigation");
		CaptureScreenshot("4328-unit-next-keyboard-focus.png");
		WindowsInputInjection.PressKey(VirtualKeyShort.RETURN);
		(await WaitForSourceAsync("בראשית יא", TimeSpan.FromSeconds(10))).Should().BeTrue(
			"Enter activates the focused next-unit action");
		(await WaitForFocusWithinAsync("NextUnitToolbarButton")).Should().BeTrue(
			"activating a persistent toolbar navigation button must not strand keyboard focus in the rebuilt carousel — focused element: {0}",
			DescribeFocusedElement());

		(await FocusControlWithKeyboardAsync("PreviousUnitToolbarButton", backward: true)).Should().BeTrue(
			"the desktop previous-unit action remains reachable after carousel navigation rebuilds the page");
		WindowsInputInjection.PressKey(VirtualKeyShort.SPACE);
		(await WaitForSourceAsync("בראשית י", TimeSpan.FromSeconds(10))).Should().BeTrue(
			"Space activates the focused previous-unit action");
		(await WaitForFocusWithinAsync("PreviousUnitToolbarButton")).Should().BeTrue(
			"the previous-unit action also keeps keyboard focus after navigation — focused element: {0}",
			DescribeFocusedElement());

		var fullscreen = await WaitForOnscreenAsync("FullScreenButton");
		fullscreen.Name.Should().Be("מסך מלא", "the dock tile must not rely on its visual caption or tooltip alone");
		CaptureScreenshot("4328-reader-dock-before-fullscreen.png");
		var dock = await WaitForOnscreenAsync("ReaderBottomBarSurface");
		dock.BoundingRectangle.Contains(fullscreen.BoundingRectangle).Should().BeTrue(
			"the visible fullscreen action is part of the desktop reader dock rather than a keyboard-only shortcut");
		fixture.TryInjectedActivationClick(fullscreen).Should().BeTrue("the fullscreen click is delivered to the app window");
		(await fixture.WaitForVisibleAsync("ExitFullScreenButton", TimeSpan.FromSeconds(10))).Should().NotBeNull(
			"the visible fullscreen action enters fullscreen");

		WindowsInputInjection.PressKey(VirtualKeyShort.F11);
		var exited = await fixture.WaitForElementAsync(
			window => window.FindAllDescendants(fixture.CF.ByAutomationId("ExitFullScreenButton"))
				.All(candidate => candidate.IsOffscreen) ? window : null,
			TimeSpan.FromSeconds(10));
		exited.Should().NotBeNull("F11 restores the ordinary reader window after pointer-entered fullscreen");
	}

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

		string? observedFirst = null;
		var first = await fixture.WaitForElementAsync(window =>
		{
			var candidate = window
				.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
				.Where(element => !string.IsNullOrWhiteSpace(element.Name) && fixture.HasCenterInsideWindow(element))
				.OrderBy(element => element.BoundingRectangle.Top)
				.FirstOrDefault();
			observedFirst = candidate?.Name ?? observedFirst;
			return candidate?.Name.StartsWith("א בֶּן־", StringComparison.Ordinal) == true ? candidate : null;
		}, TimeSpan.FromSeconds(10));
		first.Should().NotBeNull(
			"the far target realizes Jeremiah 52 rows rather than leaving the previous chapter visible — first visible row: {0}",
			observedFirst ?? "<none>");
	}

	private async Task<bool> FocusControlWithKeyboardAsync(string automationId, bool backward = false)
	{
		for (var press = 0; press < 24; press++)
		{
			if (IsFocusWithin(automationId))
			{
				return true;
			}

			fixture.AssertForeground();
			if (backward)
			{
				WindowsInputInjection.PressChord([VirtualKeyShort.SHIFT], VirtualKeyShort.TAB);
			}
			else
			{
				WindowsInputInjection.PressKey(VirtualKeyShort.TAB);
			}
			await Task.Delay(180, TestContext.Current.CancellationToken);
		}

		return IsFocusWithin(automationId);
	}

	private async Task<bool> WaitForFocusWithinAsync(string automationId)
	{
		var deadline = DateTime.UtcNow.AddSeconds(3);
		while (DateTime.UtcNow < deadline)
		{
			if (IsFocusWithin(automationId))
			{
				return true;
			}
			await Task.Delay(100, TestContext.Current.CancellationToken);
		}
		return IsFocusWithin(automationId);
	}

	private string DescribeFocusedElement()
	{
		try
		{
			var focused = fixture.Automation.FocusedElement();
			return focused is null
				? "<none>"
				: $"{focused.ControlType} id='{focused.Properties.AutomationId.ValueOrDefault}' name='{focused.Properties.Name.ValueOrDefault}'";
		}
		catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
		{
			return "<unavailable>";
		}
	}

	private bool IsFocusWithin(string automationId)
	{
		AutomationElement? focused;
		try
		{
			focused = fixture.Automation.FocusedElement();
		}
		catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
		{
			return false;
		}

		if (focused?.Properties.ProcessId.ValueOrDefault != fixture.App.ProcessId)
		{
			return false;
		}

		for (AutomationElement? node = focused; node is not null; node = node.Parent)
		{
			if (node.Properties.AutomationId.ValueOrDefault == automationId)
			{
				return true;
			}
		}

		return false;
	}

	private void CaptureScreenshot(string name)
	{
		var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
		Directory.CreateDirectory(artifacts);
		using var capture = Capture.Element(fixture.MainWindow);
		capture.ToFile(Path.Join(artifacts, name));
	}

	private async Task<AutomationElement> WaitForOnscreenAsync(string automationId)
	{
		var element = await fixture.WaitForElementAsync(window => window
			.FindAllDescendants(fixture.CF.ByAutomationId(automationId))
			.FirstOrDefault(candidate => !candidate.IsOffscreen && candidate.BoundingRectangle.Width > 0
				&& fixture.HasCenterInsideWindow(candidate)), TimeSpan.FromSeconds(15));
		element.Should().NotBeNull($"{automationId} is realized on screen");
		return element!;
	}

	private async Task<bool> WaitForSourceAsync(string source, TimeSpan timeout)
	{
		var deadline = DateTime.UtcNow.Add(timeout);
		while (DateTime.UtcNow < deadline)
		{
			if (fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("PerekSource"))
				.Any(candidate => !candidate.IsOffscreen && candidate.Name == source))
			{
				return true;
			}
			await Task.Delay(100, TestContext.Current.CancellationToken);
		}
		return false;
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
