using BibleOnSite.Controls;
using BibleOnSite.Config;
using BibleOnSite.Helpers;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using FluentAssertions;
using Microsoft.Maui.Controls;
using Microsoft.Maui.Graphics;

namespace BibleOnSite.Tests.Controls;

/// <summary>
/// Toolbar parity guard for #2061 and the #2467 navigation-capsule contract:
/// every page builds its chrome from <see cref="SharedTopBar"/>, so these
/// tests pin the shared geometry, the hamburger/Back capsule order and the
/// disabled-at-root Back state instead of per-page margins.
/// </summary>
[Collection(PreferencesServiceCollection.Name)]
public class SharedTopBarTests : IDisposable
{
    public SharedTopBarTests()
    {
        PreferencesService.Initialize(new InMemoryPreferencesStorage());
    }

    public void Dispose()
    {
        HomeUxPreview.TestEnabled = null;
        BackChrome.TestPlatform = null;
        PreferencesService.ResetForTesting();
    }

    [Fact]
    public void Preview_UsesLargeLabelledBackAndHomeActions()
    {
        HomeUxPreview.TestEnabled = true;
        var bar = new SharedTopBar { NavigationAutomationId = "LegacyMenu", ShowBack = false };
        var band = ((Grid)bar.Content!).Children.OfType<Grid>().Single();

        band.HeightRequest.Should().Be(72);
        band.BackgroundColor.Should().Be(Colors.White);
        bar.NavigationButton.AutomationId.Should().Be("TopBarBackButton");
        bar.BackButton.AutomationId.Should().Be("TopBarHomeButton");
        bar.BackButton.IsVisible.Should().BeTrue("Home remains available when the old Back preference is hidden");
        bar.BackButton.IsEnabled.Should().BeTrue();
        bar.BackButton.Text.Should().Be(Fonts.FluentUI.home_24_regular);
        SemanticProperties.GetDescription(bar.BackButton).Should().Be("מסך הבית");
        SemanticProperties.GetDescription(bar.NavigationButton).Should().Be("חזרה");
        var pill = new ToolbarPill();
        pill.HeightRequest.Should().Be(bar.BackButton.HeightRequest);
        pill.BackgroundColor.Should().Be(bar.BackButton.BackgroundColor);
        pill.BackgroundColor.Should().Be(Colors.White);
        var search = new Entry();
        bar.CenterContent = search;
        bar.CenterContent.Should().BeSameAs(search, "the search entry keeps its own styling");
        var title = new Button { WidthRequest = 200, BackgroundColor = Colors.Blue };
        bar.CenterContent = title;
        title.BackgroundColor.Should().Be(Colors.White);
        title.WidthRequest.Should().Be(200, "the shared treatment must preserve the title width");
        band.ColumnDefinitions[2].Width.Value.Should().Be(0, "an empty action slot must not steal search width");
        bar.TrailingContent = new Button();
        band.ColumnDefinitions[2].Width.Should().Be(GridLength.Auto);
        bar.TrailingContent.IsVisible = false;
        band.ColumnDefinitions[2].Width.Value.Should().Be(0, "a hidden clear action must not reserve width either");
        bar.TrailingContent.IsVisible = true;
        band.ColumnDefinitions[2].Width.Should().Be(GridLength.Auto);
        bar.TrailingContent = null;
        band.ColumnDefinitions[2].Width.Value.Should().Be(0);
        foreach (var button in new[] { bar.NavigationButton, bar.BackButton })
        {
            button.WidthRequest.Should().BeGreaterThanOrEqualTo(48);
            button.HeightRequest.Should().BeGreaterThanOrEqualTo(48);
        }
    }

    [Fact]
    public void Preview_BackWithoutAnInjectedHandlerKeepsAnUnattachedBarUsable()
    {
        HomeUxPreview.TestEnabled = true;
        var bar = new SharedTopBar { BackStateProvider = () => true };
        bar.RefreshBackState();

        bar.NavigationButton.SendClicked();

        bar.NavigationButton.IsEnabled.Should().BeTrue();
        bar.BackButton.IsEnabled.Should().BeTrue();
    }

    [Theory]
    [InlineData(InAppBackButtonPreference.PlatformDefault, true)]
    [InlineData(InAppBackButtonPreference.Hide, false)]
    [InlineData(InAppBackButtonPreference.Show, true)]
    public void HomeNavigation_RespectsAndroidBackVisibilityBeforeAndAfterNavigation(
        InAppBackButtonPreference preference, bool showBack)
    {
        HomeUxPreview.TestEnabled = true;
        BackChrome.TestPlatform = BackChromePlatform.Android;
        PreferencesService.Instance.InAppBackButton = preference;
        var bar = new SharedTopBar();
        var page = new ContentPage { Content = bar };
        Shell.SetNavBarIsVisible(page, false);

        bar.NavigationButton.IsVisible.Should().Be(showBack);
        bar.BackButton.IsVisible.Should().BeTrue("Home stays visible independently of the Back preference");

        BackChrome.Apply(page);

        bar.NavigationButton.IsVisible.Should().Be(showBack, "navigation must not reflow the band");
        bar.BackButton.IsVisible.Should().BeTrue();
    }

    [Fact]
    public void Preview_HomeReturnsToTheRootIndependentlyOfBackState()
    {
        HomeUxPreview.TestEnabled = true;
        var navigator = new Mock<IAppNavigator>();
        navigator.Setup(n => n.GoToAsync(It.IsAny<string>())).Returns(Task.CompletedTask);
        var bar = new SharedTopBar { Navigator = navigator.Object, ShowBack = false };
        bar.RefreshBackState(0);

        bar.BackButton.SendClicked();

        navigator.Verify(n => n.GoToAsync($"//{AppRoutes.Perek}"), Times.Once);
        bar.NavigationButton.IsEnabled.Should().BeFalse();
        bar.BackButton.IsEnabled.Should().BeTrue();
    }

    [Fact]
    public void Preview_BackRevalidatesTheLiveSurfaceAndNeverOpensADrawer()
    {
        HomeUxPreview.TestEnabled = true;
        var bar = new SharedTopBar();
        var ownsSurface = true;
        var backCalls = 0;
        var flyoutCalls = 0;
        bar.BackStateProvider = () => ownsSurface;
        bar.BackInvoker = () => { backCalls++; return true; };
        bar.FlyoutOpener = () => flyoutCalls++;
        bar.RefreshBackState();
        bar.NavigationButton.SendClicked();
        backCalls.Should().Be(1);

        ownsSurface = false;
        bar.NavigationButton.SendClicked();
        backCalls.Should().Be(1, "a stale painted Back must not leave the root");
        bar.NavigationButton.IsEnabled.Should().BeFalse();
        bar.BackButton.IsEnabled.Should().BeTrue("Home is independent of the Back stack");
        flyoutCalls.Should().Be(0);
    }

    [Theory]
    [InlineData(FlowDirection.LeftToRight, Fonts.FluentUI.arrow_left_24_regular)]
    [InlineData(FlowDirection.RightToLeft, Fonts.FluentUI.arrow_right_24_regular)]
    public void Preview_BackArrowFollowsDirectionWithoutReplacingHome(FlowDirection direction, string glyph)
    {
        HomeUxPreview.TestEnabled = true;
        var bar = new SharedTopBar();
        _ = new ContentPage { FlowDirection = direction, Content = bar };

        bar.NavigationButton.Text.Should().Be(glyph);
        bar.BackButton.Text.Should().Be(Fonts.FluentUI.home_24_regular);
    }

    [Fact]
    public void Preview_DisablesLegacyDrawerRequests()
    {
        HomeUxPreview.TestEnabled = true;
        var shell = new AdaptiveShellStub();

        SharedTopBar.RequestNavPane(shell);

        shell.Toggles.Should().Be(0);
        shell.FlyoutIsPresented.Should().BeFalse();
    }

    [Fact]
    public void SharedTopBar_HasReaderBandGeometry()
    {
        var bar = new SharedTopBar();

        var container = bar.Content.Should().BeOfType<Grid>().Subject;
        container.MinimumHeightRequest.Should().Be(56);

        var band = container.Children.OfType<Grid>().Single();
        band.HeightRequest.Should().Be(56);
        band.ColumnDefinitions.Select(column => column.Width.Value)
            .Should().Equal(new[] { GridLength.Auto.Value, GridLength.Star.Value, GridLength.Auto.Value },
                "both edge groups size to their content; the trailing host reserves 48px when empty");

        var separator = container.Children.OfType<BoxView>().Single();
        separator.HeightRequest.Should().Be(1);
        separator.VerticalOptions.Should().Be(LayoutOptions.End);
    }

    [Fact]
    public void SharedTopBar_HamburgerMatchesReaderButton()
    {
        var bar = new SharedTopBar();

        bar.NavigationButton.Text.Should().Be(Fonts.FluentUI.navigation_24_regular);
        bar.NavigationButton.FontFamily.Should().Be("FluentIcons");
        bar.NavigationButton.FontSize.Should().Be(24);
        bar.NavigationButton.BackgroundColor.Should().Be(Colors.Transparent);
        SemanticProperties.GetDescription(bar.NavigationButton)
            .Should().Be("פתיחת תפריט הניווט");
    }

    [Fact]
    public void SharedTopBar_Capsule_KeepsHamburgerFirstAndBackSecond()
    {
        // The contract (#2467): in the app's RTL band the hamburger is the
        // far-right control and Back is its immediate neighbour toward the
        // center — in flow order hamburger first, Back second, inside one pill.
        var bar = new SharedTopBar { ShowBack = true };

        var capsule = bar.NavCapsule;
        capsule.Children[0].Should().BeSameAs(bar.NavigationButton,
            "the hamburger owns the start edge so it stays the far-right control in RTL");
        capsule.Children[1].Should().BeSameAs(bar.BackButton,
            "Back is immediately beside the hamburger inside the same capsule");
        capsule.Should().BeOfType<HorizontalStackLayout>();
        capsule.Parent.Should().BeOfType<Border>().Which.StrokeShape
            .Should().BeOfType<Microsoft.Maui.Controls.Shapes.RoundRectangle>()
            .Which.CornerRadius.Should().Be(new CornerRadius(SharedTopBar.PillCornerRadius),
                "the capsule reuses the title pill's corner radius");
    }

    [Fact]
    public void SharedTopBar_Capsule_HasNoInnerInset_SoSegmentFillsReachTheEdge()
    {
        // #3683: a 2-unit horizontal border inset left a pill-colored sliver
        // between the active segment fill (pressed/hover/disabled) and the
        // capsule's rounded edge. The buttons' bounds must hug the border's
        // inner edge; the border's own shape clip keeps the fill inside the
        // outer curve.
        var bar = new SharedTopBar { ShowBack = true };

        bar.NavCapsule.Parent.Should().BeOfType<Border>().Which.Padding
            .Should().Be(Thickness.Zero);

        // The segments keep the capsule's exact footprint: the folded inset
        // makes each hit target EdgeWidth+2 wide with no spacing, so the
        // divider and outer edges sit exactly where they did before #3683.
        bar.NavCapsule.Spacing.Should().Be(0);
        bar.NavigationButton.WidthRequest.Should().Be(SharedTopBar.CapsuleSegmentWidth);
        bar.BackButton.WidthRequest.Should().Be(SharedTopBar.CapsuleSegmentWidth);
    }

    [Fact]
    public void SharedTopBar_BackButton_IsARecognizableLocalizedIcon()
    {
        var bar = new SharedTopBar { ShowBack = true };

        bar.BackButton.FontFamily.Should().Be("FluentIcons");
        SemanticProperties.GetDescription(bar.BackButton).Should().Be("חזור");
        bar.BackButton.AutomationId.Should().Be("TopBarBackButton");
    }

    [Fact]
    public void SharedTopBar_BackGlyph_MirrorsWithEffectiveFlowDirection()
    {
        var rtlPage = new ContentPage { FlowDirection = FlowDirection.RightToLeft };
        var rtlBar = new SharedTopBar();
        rtlPage.Content = rtlBar;
        rtlBar.BackButton.Text.Should().Be(Fonts.FluentUI.arrow_right_24_regular,
            "RTL Back points toward the leading (right) edge");

        var ltrPage = new ContentPage { FlowDirection = FlowDirection.LeftToRight };
        var ltrBar = new SharedTopBar();
        ltrPage.Content = ltrBar;
        ltrBar.BackButton.Text.Should().Be(Fonts.FluentUI.arrow_left_24_regular,
            "LTR Back points toward the leading (left) edge");
    }

    [Fact]
    public void SharedTopBar_BackSlot_StaysVisibleButDisabledAtRoot()
    {
        // Root versus pushed must not reorder chrome: the slot stays present
        // and grey instead of shifting the hamburger (#2467).
        var bar = new SharedTopBar { ShowBack = true };
        new ContentPage().Content = bar; // an unnavigated page has no back stack

        bar.RefreshBackState();

        bar.BackButton.IsVisible.Should().BeTrue("the slot is reserved at a root destination");
        bar.BackButton.IsEnabled.Should().BeFalse("nothing to return to at a root destination");
        bar.BackEnabled.Should().BeFalse();
    }

    [Fact]
    public void SharedTopBar_BackSlot_DisabledIsGenuinelyNonActionable()
    {
        var bar = new SharedTopBar { ShowBack = true };
        new ContentPage().Content = bar;
        var invocations = 0;
        bar.BackInvoker = () => { invocations++; return true; };

        bar.BackButton.SendClicked();

        invocations.Should().Be(0, "a disabled Back must not reach the back pipeline");
    }

    [Fact]
    public void SharedTopBar_BackSlot_EnabledByTransientReturnState()
    {
        // A root page that owns a transient surface (focused pasuk, open
        // sheet) reports it through the provider — the same surfaces the
        // shared back pipeline consumes first.
        var bar = new SharedTopBar { ShowBack = true };
        new ContentPage().Content = bar;
        bar.BackStateProvider = () => true;

        bar.RefreshBackState();

        bar.BackButton.IsEnabled.Should().BeTrue();
    }

    [Fact]
    public void SharedTopBar_BackClick_RevalidatesBeforeRouting()
    {
        var ownsSurface = false;
        var bar = new SharedTopBar { ShowBack = true };
        new ContentPage().Content = bar;
        bar.BackStateProvider = () => ownsSurface;
        var invocations = 0;
        bar.BackInvoker = () => { invocations++; return true; };

        bar.RefreshBackState();
        bar.BackButton.SendClicked();
        invocations.Should().Be(0, "a root with no return surface must never route Back");

        ownsSurface = true;
        bar.RefreshBackState();
        bar.BackButton.SendClicked();
        invocations.Should().Be(1, "an enabled Back rides the shared pipeline");

        ownsSurface = false;
        // The state flipped after the click — the next press re-verifies and
        // can never skip straight to exiting the app.
        bar.BackButton.SendClicked();
        invocations.Should().Be(1);
        bar.BackButton.IsEnabled.Should().BeFalse();
    }

    [Fact]
    public void SharedTopBar_HiddenBackSlot_KeepsHamburgerAnchored()
    {
        // Android default/hide removes the Back affordance entirely; the
        // hamburger remains the first (far-right) control in the capsule.
        var bar = new SharedTopBar { ShowBack = false };

        bar.BackButton.IsVisible.Should().BeFalse();
        bar.NavCapsule.Children[0].Should().BeSameAs(bar.NavigationButton);
    }

    /// <summary>
    /// The #2927 regression guard. At 5.0.210 the article header's Auto
    /// column laid the title out beside a default-visible in-content Back
    /// button, then the navigation-time <see cref="BackChrome"/> apply
    /// corrected it to hidden a frame later — collapsing the column and
    /// reflowing the title. The invariant the migration must keep: the
    /// visibility the capsule settles on at attach (the first laid-out
    /// frame) equals the one the post-navigation apply computes, so no
    /// late chrome correction can shift the band.
    /// </summary>
    [Theory]
    [InlineData(BackChromePlatform.Android, InAppBackButtonPreference.PlatformDefault, false)]
    [InlineData(BackChromePlatform.Android, InAppBackButtonPreference.Hide, false)]
    [InlineData(BackChromePlatform.Android, InAppBackButtonPreference.Show, true)]
    [InlineData(BackChromePlatform.Apple, InAppBackButtonPreference.PlatformDefault, true)]
    [InlineData(BackChromePlatform.Apple, InAppBackButtonPreference.Hide, true)]
    [InlineData(BackChromePlatform.Windows, InAppBackButtonPreference.Show, false)]
    [InlineData(BackChromePlatform.Other, InAppBackButtonPreference.PlatformDefault, true)]
    public void SharedTopBar_BackSlot_IsSettledAtAttach_BeforeAnyNavigationApply(
        BackChromePlatform platform, InAppBackButtonPreference preference, bool expected)
    {
        BackChrome.TestPlatform = platform;
        PreferencesService.Instance.InAppBackButton = preference;

        var bar = new SharedTopBar();
        // Parenting the bar is what the XAML loader does inside the page's
        // InitializeComponent — the last moment before first layout.
        var page = new ContentPage { Content = bar };
        var atAttach = bar.BackButton.IsVisible;

        // The navigation-time apply runs after the first frame can paint.
        BackChrome.Apply(page);

        atAttach.Should().Be(expected,
            "the persisted policy must own the Back slot before the first frame");
        bar.BackButton.IsVisible.Should().Be(atAttach,
            "the navigation-time apply must never flip capsule visibility — that flip is the reflow");
        bar.ShowBack.Should().Be(expected);
    }

    [Fact]
    public void SharedTopBar_Hamburger_AlwaysOpensFlyout()
    {
        // The hamburger is never repurposed into Back/Close (#2467): there is
        // no interceptor seam — a tap only opens the flyout.
        var bar = new SharedTopBar();
        var opened = false;

        bar.FlyoutOpener = () => { opened = true; };
        bar.NavigationButton.SendClicked();

        opened.Should().BeTrue();
    }

    [Fact]
    public void SharedTopBar_Hamburger_WithoutOpener_IsAHarmlessNoOp()
    {
        // With no injected opener and no live Shell, a tap still must not
        // crash — the flyout fallback just has nowhere to go.
        var bar = new SharedTopBar();

        var act = () => bar.NavigationButton.SendClicked();

        act.Should().NotThrow();
    }

    /// <summary>A Shell implementing the #2766 adaptive-pane contract.</summary>
    private sealed class AdaptiveShellStub : Shell, IAdaptiveNavPane
    {
        public int Toggles;

        public void ToggleNavPane() => Toggles++;
    }

    [Fact]
    public void SharedTopBar_RequestNavPane_AdaptiveShell_TogglesInsteadOfOpening()
    {
        // Windows locked-pane path (#2766): the hamburger collapses and
        // re-expands the pinned pane — it must not also toggle the overlay.
        var shell = new AdaptiveShellStub();

        SharedTopBar.RequestNavPane(shell);
        SharedTopBar.RequestNavPane(shell);

        shell.Toggles.Should().Be(2, "every press toggles the adaptive pane");
        shell.FlyoutIsPresented.Should().BeFalse(
            "the overlay is not driven when the pane contract handles the press");
    }

    [Fact]
    public void SharedTopBar_RequestNavPane_PlainShell_PresentsTheOverlay()
    {
        var shell = new Shell();

        SharedTopBar.RequestNavPane(shell);

        shell.FlyoutIsPresented.Should().BeTrue(
            "a Shell without the adaptive contract keeps the open-only flyout");
    }

    [Fact]
    public void SharedTopBar_RequestNavPane_NoShell_IsANoOp()
    {
        var act = () => SharedTopBar.RequestNavPane(null);

        act.Should().NotThrow();
    }

    [Fact]
    public void SharedTopBar_BackEnabled_FollowsTheStackDepthBoundary()
    {
        // stackDepth > 1 is the stack-side half of the Back state: exactly one
        // page (a root) keeps the slot disabled even though it stays visible.
        var bar = new SharedTopBar { ShowBack = true };

        bar.RefreshBackState(0);
        bar.BackEnabled.Should().BeFalse();
        bar.RefreshBackState(1);
        bar.BackEnabled.Should().BeFalse("a root page has nothing to go back to");

        bar.RefreshBackState(2);
        bar.BackEnabled.Should().BeTrue("a pushed page in the stack enables Back");
        bar.BackButton.IsEnabled.Should().BeTrue();
    }

    [Fact]
    public void SharedTopBar_BackGlyph_SkipsUndecidedAndNonVisualAncestors()
    {
        // Elements that never pin a flow direction (MatchParent) and
        // non-visual ancestors like the Window are skipped on the walk up.
        // When nothing decides, the Hebrew RTL default wins over any locale.
        var bar = new SharedTopBar();
        var host = new ContentView();
        var page = new ContentPage
        {
            FlowDirection = FlowDirection.MatchParent,
            Content = host,
        };
        _ = new Window(page);
        host.Content = bar;

        bar.BackButton.Text.Should().Be(Fonts.FluentUI.arrow_right_24_regular,
            "no ancestor pinned a direction, so the RTL default applies");
    }

    [Fact]
    public void SharedTopBar_BackSlot_WithoutPageAncestor_StaysDisabled()
    {
        // A bar outside the visual tree has no Page ancestor at all — the
        // ancestor walk must end safely instead of inventing a stack.
        var bar = new SharedTopBar { ShowBack = true };

        bar.RefreshBackState();

        bar.BackEnabled.Should().BeFalse("no Page ancestor means no back stack");
    }

    [Fact]
    public void SharedTopBar_BackSlot_WalksPastNonPageAncestors()
    {
        // Intermediate containers are not Pages — the stack-depth walk must
        // skip them and still land on the hosting Page's navigation stack.
        var bar = new SharedTopBar { ShowBack = true };
        var host = new ContentView();
        _ = new ContentPage { Content = host };
        host.Content = bar;

        bar.RefreshBackState();

        bar.BackEnabled.Should().BeFalse(
            "an unnavigated page past a ContentView wrapper still has no return target");
    }

    [Fact]
    public void SharedTopBar_BackClick_WithoutInvokerOrWindow_IsASafeNoOp()
    {
        // The default route is the shared IWindow.BackButtonClicked pipeline.
        // A bar outside any window has nothing to route to and must not throw.
        var bar = new SharedTopBar { ShowBack = true };
        bar.BackStateProvider = () => true;
        bar.RefreshBackState();

        var act = () => bar.BackButton.SendClicked();

        act.Should().NotThrow();
        bar.BackEnabled.Should().BeTrue("the provider still reports its surface");
    }

    private sealed class BackConsumingPage : ContentPage
    {
        public int BackPresses;

        protected override bool OnBackButtonPressed()
        {
            BackPresses++;
            return true;
        }
    }

    [Fact]
    public void SharedTopBar_BackClick_WithoutInvoker_RidesTheWindowBackPipeline()
    {
        // With no injected invoker the press reaches the real pipeline:
        // IWindow.BackButtonClicked dispatches to the page's own back
        // handling, which consumes it — never an app exit (#2467).
        var bar = new SharedTopBar { ShowBack = true };
        var page = new BackConsumingPage { Content = new ContentView { Content = bar } };
        _ = new Window(page);
        bar.BackStateProvider = () => true;
        bar.RefreshBackState();

        bar.BackButton.SendClicked();

        page.BackPresses.Should().Be(1,
            "the default invoker rides IWindow.BackButtonClicked into the page");
    }

    [Fact]
    public void SharedTopBar_BackClick_WindowDeclinesBack_LeavesStateIntact()
    {
        // The same default route when the page has nothing to consume: the
        // shared pipeline declines and the slot stays painted enabled.
        var bar = new SharedTopBar { ShowBack = true };
        var page = new ContentPage { Content = new ContentView { Content = bar } };
        _ = new Window(page);
        bar.BackStateProvider = () => true;
        bar.RefreshBackState();

        var act = () => bar.BackButton.SendClicked();

        act.Should().NotThrow();
        bar.BackEnabled.Should().BeTrue("the provider still owns the transient surface");
    }

    [Fact]
    public void SharedTopBar_CenterAndTrailingContent_RoundTrip()
    {
        var bar = new SharedTopBar();
        var center = new Label { Text = "center" };
        var trailing = new Label { Text = "trailing" };

        bar.CenterContent = center;
        bar.TrailingContent = trailing;

        bar.CenterContent.Should().BeSameAs(center);
        bar.TrailingContent.Should().BeSameAs(trailing);
    }

    [Fact]
    public void SharedTopBar_BarVisibleHidesControlsButKeepsSeparator()
    {
        var bar = new SharedTopBar();
        var container = (Grid)bar.Content!;
        var separator = container.Children.OfType<BoxView>().Single();

        bar.BarVisible = false;
        bar.BarVisible.Should().BeFalse();

        container.Children.OfType<Grid>().Single().IsVisible.Should().BeFalse();
        separator.IsVisible.Should().BeTrue("the reader keeps the hairline under the search overlay");
        bar.BarVisible = true;
        container.Children.OfType<Grid>().Single().IsVisible.Should().BeTrue();
    }

    [Fact]
    public void SharedTopBar_NavigationAutomationId_AppliesToHamburger()
    {
        var bar = new SharedTopBar { NavigationAutomationId = "AuthorsNavigationButton" };

        bar.NavigationAutomationId.Should().Be("AuthorsNavigationButton");
        bar.NavigationButton.AutomationId.Should().Be("AuthorsNavigationButton");
    }

    [Fact]
    public void HomeNavigation_KeyboardFocusUsesHomeEvenAtTheRoot()
    {
        HomeUxPreview.TestEnabled = true;
        var bar = new SharedTopBar();
        var page = new ContentPage { Content = bar };
        bar.RefreshBackState(0);

        bar.NavigationButton.IsEnabled.Should().BeFalse();
        bar.NavigationFocusTarget.Should().BeSameAs(bar.BackButton);
        SharedTopBar.FocusNavigationButton(page).Should().BeTrue();
    }

    [Fact]
    public void HomeNavigation_SearchMeasuresTheActualCapsuleAndTrailingAction()
    {
        HomeUxPreview.TestEnabled = true;
        var bar = new SharedTopBar { TrailingContent = new Button() };
        var band = ((Grid)bar.Content!).Children.OfType<Grid>().Single();
        var capsule = band.Children.OfType<Border>().Single();
        var trailing = band.Children.OfType<ContentView>().Single(view => Grid.GetColumn(view) == 2);

        capsule.Arrange(new Rect(0, 0, 112, 52));
        trailing.Arrange(new Rect(0, 0, 52, 52));

        bar.EdgeChromeWidth.Should().Be(164);
    }

    [Fact]
    public void SharedTopBar_FocusNavigationButton_WithoutBar_ReturnsFalse()
    {
        // No usable bar in the tree — the caller keeps its page-specific
        // fallback instead of pretending focus landed (#2766).
        var page = new ContentPage { Content = new Label { Text = "no bar" } };

        SharedTopBar.FocusNavigationButton(page).Should().BeFalse();
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public void SharedTopBar_FocusNavigationButton_UnusableBar_ReturnsFalse(
        bool isEnabled, bool isVisible)
    {
        // A disabled or hidden hamburger is not a keyboard entry point.
        var bar = new SharedTopBar();
        var page = new ContentPage { Content = bar };
        bar.NavigationButton.IsEnabled = isEnabled;
        bar.NavigationButton.IsVisible = isVisible;

        SharedTopBar.FocusNavigationButton(page).Should().BeFalse();
    }

    [Fact]
    public void SharedTopBar_FocusNavigationButton_UsableBar_FocusesTheHamburger()
    {
        var bar = new SharedTopBar();
        var page = new ContentPage { Content = bar };

        SharedTopBar.FocusNavigationButton(page).Should().BeTrue(
            "an enabled, visible hamburger is the shared keyboard entry point");
    }

    [Fact]
    public void SharedTopBar_FocusNavigationButton_SkipsDisabledBarForAUsableOne()
    {
        // The first SharedTopBar in tree order is not always the usable one —
        // the query keeps walking until an enabled, visible hamburger appears.
        var disabledBar = new SharedTopBar();
        var usableBar = new SharedTopBar();
        var page = new ContentPage
        {
            Content = new VerticalStackLayout { Children = { disabledBar, usableBar } },
        };
        disabledBar.NavigationButton.IsEnabled = false;

        SharedTopBar.FocusNavigationButton(page).Should().BeTrue();
    }

    [Fact]
    public void ToolbarPill_MatchesReaderPillChrome()
    {
        var pill = new ToolbarPill();

        pill.HeightRequest.Should().Be(40);
        pill.Padding.Should().Be(new Thickness(12, 0));
        pill.Margin.Should().Be(new Thickness(4, 0));
        pill.VerticalOptions.Should().Be(LayoutOptions.Center);
        pill.StrokeShape.Should().BeOfType<Microsoft.Maui.Controls.Shapes.RoundRectangle>()
            .Which.CornerRadius.Should().Be(new CornerRadius(14));
        pill.BackgroundColor.Should().Be(ToolbarPill.LightColor);
    }
}
