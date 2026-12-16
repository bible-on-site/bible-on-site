using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>
/// Fixed reader chrome must never page the unit beneath it (#2766). The
/// parasha unit heading sits beside the rows' scroll pane rather than inside
/// it, so wheel input over the heading belongs to neither scrolling nor
/// overflow navigation; only input overflowing the pane's own edge steps the
/// unit.
/// </summary>
[Collection("Offline reader")]
public sealed class ParashaWheelNavigationTests(OfflineReaderFixture fixture)
{
	[Fact]
	public async Task WheelOverFixedHeading_NeverNavigatesTheUnit()
	{
		await fixture.OpenHomeTileAsync("HomeParasha");
		var row = await fixture.WaitForElementAsync(window => window
			.FindAllDescendants(fixture.CF.ByAutomationId("ParashaName").And(fixture.CF.ByName("בראשית")))
			.FirstOrDefault(element => !element.IsOffscreen && element.IsEnabled), TimeSpan.FromSeconds(30));
		row.Should().NotBeNull("the parasha list opens with בראשית at the head of the Torah grouping");
		fixture.Click(row!);

		var heading = await fixture.WaitForElementAsync(window => window
			.FindAllDescendants(fixture.CF.ByAutomationId("ParashaUnitHeading"))
			.FirstOrDefault(element => !element.IsOffscreen), TimeSpan.FromSeconds(30));
		heading.Should().NotBeNull("the selected parasha opens its unit heading");
		heading!.Name.Should().Be("פרשת בראשית");

		var rows = await fixture.WaitForElementAsync(window => window
			.FindAllDescendants(fixture.CF.ByAutomationId("ParashaRowsCollection"))
			.FirstOrDefault(fixture.HasCenterInsideWindow), TimeSpan.FromSeconds(30));
		rows.Should().NotBeNull("the parasha rows realize before wheel input is meaningful");
		var scrollable = rows!.Patterns.Scroll.TryGetPattern(out var scroll) && scroll.VerticallyScrollable.Value;
		scrollable.Should().BeTrue("פרשת בראשית is long enough that its rows scroll inside the window");

		// Positive control: real wheel input over the rows must move them
		// before the negative heading assertion can mean anything.
		var scrolled = await ScrollRowsOnceAsync(rows);
		if (!scrolled)
		{
			CaptureScreenshot("parasha-wheel-rows-unscrolled.png");
		}
		scrolled.Should().BeTrue("ordinary wheel input over the rows scrolls them");
		CurrentHeadingName().Should().Be("פרשת בראשית", "scrolling inside the rows never pages the unit");

		// The defect this guards: one detent over the fixed heading used to
		// read as edge overflow and page the unit away from its unread rows.
		var headingCenter = CenterOf(heading);
		for (var gesture = 0; gesture < 3; gesture++)
		{
			fixture.ActivateWindow();
			fixture.WheelAt(headingCenter, -1);
		}

		var navigatedAway = await WaitForHeadingChangeAsync(TimeSpan.FromSeconds(3));
		if (navigatedAway)
		{
			CaptureScreenshot("parasha-wheel-heading-navigated.png");
		}
		navigatedAway.Should().BeFalse(
			"wheel input over the fixed unit heading is outside every reading pane and must never page the unit");
		CurrentHeadingName().Should().Be("פרשת בראשית");
	}

	private async Task<bool> ScrollRowsOnceAsync(AutomationElement rows)
	{
		var initialPercent = rows.Patterns.Scroll.TryGetPattern(out var pattern)
			? pattern.VerticalScrollPercent.Value
			: 0;
		fixture.ActivateWindow();
		fixture.WheelAt(CenterOf(rows), -2);
		var deadline = DateTime.UtcNow.AddSeconds(3);
		while (DateTime.UtcNow < deadline)
		{
			if (rows.Patterns.Scroll.TryGetPattern(out var updated)
				&& Math.Abs(updated.VerticalScrollPercent.Value - initialPercent) > 0.5)
			{
				return true;
			}
			await Task.Delay(150, TestContext.Current.CancellationToken);
		}
		return false;
	}

	private string? CurrentHeadingName() => fixture.MainWindow
		.FindAllDescendants(fixture.CF.ByAutomationId("ParashaUnitHeading"))
		.FirstOrDefault(element => !element.IsOffscreen)?.Name;

	private async Task<bool> WaitForHeadingChangeAsync(TimeSpan timeout)
	{
		var deadline = DateTime.UtcNow.Add(timeout);
		while (DateTime.UtcNow < deadline)
		{
			if (CurrentHeadingName() != "פרשת בראשית")
			{
				return true;
			}
			await Task.Delay(150, TestContext.Current.CancellationToken);
		}
		return false;
	}

	private static System.Drawing.Point CenterOf(AutomationElement element)
	{
		var bounds = element.BoundingRectangle;
		return new System.Drawing.Point(
			(int)(bounds.Left + bounds.Width / 2), (int)(bounds.Top + bounds.Height / 2));
	}

	private void CaptureScreenshot(string name)
	{
		var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
		Directory.CreateDirectory(artifacts);
		using var capture = Capture.Element(fixture.MainWindow);
		capture.ToFile(Path.Join(artifacts, name));
	}
}
