using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>
/// Real pointer-wheel coverage for #2766. The ordinary nested reader scroll
/// keeps the first wheel gestures; only overflow after the chapter reaches
/// its vertical edge overflows into the adjacent-perek navigation shared with
/// PgUp/PgDn.
/// </summary>
[Collection("Offline reader")]
public sealed class PerekWheelNavigationTests(OfflineReaderFixture fixture)
{
	[Fact]
	public async Task WheelOverflow_OpensAdjacentPerekOnlyAfterContentReachesItsEdge()
	{
		// בראשית א is deterministic and long enough to exercise real nested scrolling.
		try
		{
			await fixture.OpenChapterFromHomeAsync("בראשית 1", "בראשית א");
		}
		catch
		{
			DumpSearchState();
			CaptureScreenshot("wheel-open-failed.png");
			throw;
		}
		var list = await WaitForActiveListAsync();
		(await fixture.WaitForRealizedPasukAsync(() => CaptureScreenshot("wheel-pasuk-timeout.png")))
			.Should().NotBeNull("the chapter realizes before wheel input is meaningful");
		FirstVisiblePasuk()?.Name.Should().StartWith("א ", "the chapter opens at its first pasuk");

		var initialState = DescribeInputState(list);
		var scrolled = await ScrollReaderUntilFirstPasukLeavesAsync(list);
		scrolled.Should().BeTrue(
			"ordinary wheel input over the pasuk list must scroll it before any unit navigation; "
			+ $"initial: {initialState}; final: {DescribeInputState(list)}");
		CurrentSourceName().Should().Be("בראשית א", "wheel input that the scrollable pane can consume must not page the carousel");
		CaptureScreenshot("wheel-content-scrolled.png");

		var atEnd = false;
		for (var gesture = 0; gesture < 35 && !atEnd; gesture++)
		{
			Wheel(list, -1);
			atEnd = await WaitForVerticalEndAsync(list, TimeSpan.FromMilliseconds(450));
		}

		var reachedLastPasuk = VisiblePasukStartingWith("לא ") is not null;
		atEnd.Should().BeTrue("the chapter must reach its own vertical edge before overflow navigation is tested");
		reachedLastPasuk.Should().BeTrue("unit navigation must chain only after the final pasuk reaches the viewport");
		CurrentSourceName().Should().Be("בראשית א", "wheel input that reaches, but does not overflow, the bottom still belongs to content scrolling");

		// Exactly one detent crosses the edge. Repeating wheel input while the
		// navigation is in flight would legitimately scroll the new chapter and
		// make the start-of-chapter assertion measure the test rather than the app.
		Wheel(list, -1);
		var navigatedNext = await WaitForSourceAsync("בראשית ב", TimeSpan.FromMilliseconds(350));

		if (!navigatedNext)
		{
			CaptureScreenshot("wheel-overflow-next-missing.png");
		}
		navigatedNext.Should().BeTrue("one wheel detent overflowing the chapter's bottom steps to the next perek");
		CaptureScreenshot("wheel-overflow-next.png");

		list = await WaitForActiveListAsync();
		var nextOpenedAtStart = await WaitForFirstPasukStartingWithAsync("א ", TimeSpan.FromSeconds(10));
		if (!nextOpenedAtStart)
		{
			DumpVisiblePasukim();
			DumpCarouselState(list);
			CaptureScreenshot("wheel-next-start-missing.png");
		}
		nextOpenedAtStart.Should().BeTrue(
			"the adjacent chapter realizes its own content at its own start after wheel navigation; "
			+ $"final: {DescribeInputState(list)}");

		Wheel(list, 1);
		var navigatedBack = await WaitForSourceAsync("בראשית א", TimeSpan.FromMilliseconds(500));

		if (!navigatedBack)
		{
			CaptureScreenshot("wheel-overflow-previous-missing.png");
		}

		navigatedBack.Should().BeTrue("wheel overflow at the chapter's top steps back to the previous perek");
		CaptureScreenshot("wheel-overflow-previous.png");
	}

	private async Task<AutomationElement> WaitForActiveListAsync()
	{
		var list = await fixture.WaitForElementAsync(window => window
			.FindAllDescendants(fixture.CF.ByAutomationId("PasukimCollection"))
			.FirstOrDefault(fixture.HasCenterInsideWindow), TimeSpan.FromSeconds(30));
		list.Should().NotBeNull("the active reader's pasuk list is centered in the window");
		return list!;
	}

	private async Task<bool> WaitForFirstPasukStartingWithAsync(string prefix, TimeSpan timeout)
	{
		var deadline = DateTime.UtcNow.Add(timeout);
		while (DateTime.UtcNow < deadline)
		{
			if (FirstVisiblePasuk()?.Name.StartsWith(prefix, StringComparison.Ordinal) == true)
			{
				return true;
			}
			await Task.Delay(150, TestContext.Current.CancellationToken);
		}
		return false;
	}

	private async Task<bool> WaitForVerticalEndAsync(AutomationElement list, TimeSpan timeout)
	{
		var deadline = DateTime.UtcNow.Add(timeout);
		while (DateTime.UtcNow < deadline)
		{
			if (IsAtVerticalEnd(list))
			{
				return true;
			}
			await Task.Delay(100, TestContext.Current.CancellationToken);
		}
		return IsAtVerticalEnd(list);
	}

	private static bool IsAtVerticalEnd(AutomationElement list) =>
		list.Patterns.Scroll.TryGetPattern(out var pattern)
		&& pattern.VerticallyScrollable.Value
		&& pattern.VerticalScrollPercent.Value >= 99.5;

	private async Task<bool> ScrollReaderUntilFirstPasukLeavesAsync(AutomationElement list)
	{
		for (var gesture = 0; gesture < 6; gesture++)
		{
			Wheel(list, -4);
			if (CurrentSourceName() != "בראשית א")
			{
				return false;
			}
			var deadline = DateTime.UtcNow.AddSeconds(2);
			while (DateTime.UtcNow < deadline)
			{
				if (FirstVisiblePasuk() is { } first && !first.Name.StartsWith("א ", StringComparison.Ordinal))
				{
					return true;
				}
				await Task.Delay(150, TestContext.Current.CancellationToken);
			}
		}
		return false;
	}

	private void Wheel(AutomationElement list, double detents)
	{
		fixture.ActivateWindow();
		var bounds = list.BoundingRectangle;
		fixture.WheelAt(new System.Drawing.Point(
			(int)(bounds.Left + bounds.Width / 2), (int)(bounds.Top + bounds.Height / 2)), detents);
	}

	private string? CurrentSourceName() => fixture.MainWindow
		.FindAllDescendants(fixture.CF.ByAutomationId("PerekSource"))
		.FirstOrDefault(fixture.HasCenterInsideWindow)?.Name;

	private async Task<bool> WaitForSourceAsync(string source, TimeSpan timeout)
	{
		var deadline = DateTime.UtcNow.Add(timeout);
		while (DateTime.UtcNow < deadline)
		{
			if (CurrentSourceName() == source)
			{
				return true;
			}
			await Task.Delay(100, TestContext.Current.CancellationToken);
		}
		return false;
	}

	private void DumpSearchState()
	{
		var input = fixture.MainWindow.FindFirstDescendant(fixture.CF.ByAutomationId("PerekSearchInput"));
		Console.WriteLine($"wheel-open-diagnostics input='{input?.AsTextBox().Text ?? "<none>"}'");
		foreach (var status in fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("SearchStatus")))
		{
			Console.WriteLine($"  status='{status.Name}' offscreen={status.IsOffscreen} rect={status.BoundingRectangle}");
		}
		foreach (var result in fixture.MainWindow.FindAllDescendants(fixture.CF.ByName("בראשית א")))
		{
			Console.WriteLine($"  result rect={result.BoundingRectangle} offscreen={result.IsOffscreen} "
				+ $"centerInside={fixture.HasCenterInsideWindow(result)} rendered={fixture.IsRenderedAtCenter(result)}");
		}
	}

	private string DescribeInputState(AutomationElement list)
	{
		var scroll = list.Patterns.Scroll.TryGetPattern(out var pattern)
			? $"scrollable={pattern.VerticallyScrollable.Value}, percent={pattern.VerticalScrollPercent.Value:0.###}"
			: "no UIA scroll pattern";
		return $"{scroll}; first='{FirstVisiblePasuk()?.Name ?? "<none>"}'; source='{CurrentSourceName() ?? "<none>"}'";
	}

	private AutomationElement? FirstVisiblePasuk() => VisiblePasukim().FirstOrDefault();

	private AutomationElement? VisiblePasukStartingWith(string prefix) => VisiblePasukim()
		.FirstOrDefault(element => element.Name.StartsWith(prefix, StringComparison.Ordinal));

	private IEnumerable<AutomationElement> VisiblePasukim() => fixture.MainWindow
		.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
		.Where(element => !string.IsNullOrWhiteSpace(element.Name) && fixture.HasCenterInsideWindow(element))
		.OrderBy(element => element.BoundingRectangle.Top)
		.ThenBy(element => element.BoundingRectangle.Left);

	private void DumpVisiblePasukim()
	{
		Console.WriteLine("wheel-visible-pasukim:");
		foreach (var (index, pasuk) in VisiblePasukim().Take(16).Index())
		{
			var rendered = "<untested>";
			try
			{
				rendered = fixture.IsRenderedAtCenter(pasuk).ToString();
			}
			catch (UnauthorizedAccessException exception)
			{
				rendered = $"hit-test denied: {exception.Message}";
			}
			Console.WriteLine($"  #{index} rect={pasuk.BoundingRectangle} rendered={rendered} name='{pasuk.Name}'");
		}
	}

	private void DumpCarouselState(AutomationElement list)
	{
		Console.WriteLine("wheel-carousel-state:");
		for (AutomationElement? node = list; node is not null; node = node.Parent)
		{
			var scroll = node.Patterns.Scroll.TryGetPattern(out var pattern)
				? $" hscroll={pattern.HorizontallyScrollable.Value}/{pattern.HorizontalScrollPercent.Value:0.###} vscroll={pattern.VerticallyScrollable.Value}/{pattern.VerticalScrollPercent.Value:0.###} hview={pattern.HorizontalViewSize.Value:0.###}"
				: string.Empty;
			Console.WriteLine($"  parent type={node.ControlType} id='{node.Properties.AutomationId.ValueOrDefault}' name='{node.Properties.Name.ValueOrDefault}' offscreen={node.Properties.IsOffscreen.ValueOrDefault} rect={node.BoundingRectangle}{scroll}");
			if (ReferenceEquals(node, fixture.MainWindow))
			{
				break;
			}
		}
		foreach (var header in fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("PerekHeader")))
		{
			Console.WriteLine($"  header name='{header.Properties.Name.ValueOrDefault}' offscreen={header.Properties.IsOffscreen.ValueOrDefault} rect={header.BoundingRectangle} centerInside={fixture.HasCenterInsideWindow(header)}");
		}
	}

	private void CaptureScreenshot(string name)
	{
		var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
		Directory.CreateDirectory(artifacts);
		using var capture = Capture.Element(fixture.MainWindow);
		capture.ToFile(Path.Join(artifacts, name));
	}
}
