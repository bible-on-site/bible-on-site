using Microsoft.Maui.Handlers;
using Microsoft.Maui.Platform;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Media;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using HtmlAgilityPack;
using WinBrush = Microsoft.UI.Xaml.Media.Brush;
using WinFlowDirection = Microsoft.UI.Xaml.FlowDirection;
using WinSpan = Microsoft.UI.Xaml.Documents.Span;
using WinTextWrapping = Microsoft.UI.Xaml.TextWrapping;

namespace BibleOnSite.Handlers;

/// <summary>
/// Windows handler for HtmlView control.
/// Uses RichTextBlock with HtmlAgilityPack for proper HTML parsing.
/// </summary>
public class HtmlViewHandler : ViewHandler<HtmlView, RichTextBlock>
{
    /// <summary>Compact size shared by sup runs and generated note-list
    /// markers — the same scale HtmlRuns uses, so both resolve identically
    /// under the view's font size (#2723).</summary>
    private const double ScriptScale = 0.75;

    /// <summary>Baseline raise for the compact script runs — the fraction a
    /// CSS <c>vertical-align: super</c> lifts the marker above the text
    /// baseline (#2723).</summary>
    private const double ScriptRaise = 0.33;

    /// <summary>Breathing room above and below a horizontal rule, in em of the
    /// view's font size.</summary>
    private const double HorizontalRuleGapEm = 0.75;

    private const string HorizontalRuleTag = "html-hr";
    private readonly List<Microsoft.UI.Xaml.Controls.Border> _horizontalRules = [];

    /// <summary>The brush a document <see cref="Hyperlink"/> paints with — the
    /// inline reference's color the note markers must match.</summary>
    private static WinBrush AccentBrush =>
        Microsoft.UI.Xaml.Application.Current?.Resources.TryGetValue("AccentTextFillColorPrimaryBrush", out var brush) == true &&
        brush is WinBrush resolved
            ? resolved
            : new Microsoft.UI.Xaml.Media.SolidColorBrush(Microsoft.UI.Colors.DodgerBlue);

    public static IPropertyMapper<HtmlView, HtmlViewHandler> PropertyMapper = new PropertyMapper<HtmlView, HtmlViewHandler>(ViewMapper)
    {
        [nameof(HtmlView.HtmlContent)] = MapHtmlContent,
        [nameof(HtmlView.TextColor)] = MapTextColor,
        [nameof(HtmlView.FontSize)] = MapFontSize,
        [nameof(HtmlView.FontFactor)] = MapFontFactor,
        [nameof(HtmlView.TextAlignment)] = MapTextAlignment,
        [nameof(HtmlView.TextDirection)] = MapTextDirection,
        [nameof(HtmlView.LineHeight)] = MapLineHeight,
        [nameof(HtmlView.H1FontSizeMultiplier)] = MapHeaderStyles,
        [nameof(HtmlView.H2FontSizeMultiplier)] = MapHeaderStyles,
        [nameof(HtmlView.H3FontSizeMultiplier)] = MapHeaderStyles
    };

    public HtmlViewHandler() : base(PropertyMapper)
    {
    }

    protected override RichTextBlock CreatePlatformView()
    {
        return new RichTextBlock
        {
            FontFamily = this.GetRequiredService<IFontManager>()
                .GetFontFamily(Microsoft.Maui.Font.OfSize(BrandFonts.RegularFamily, 14)),
            TextWrapping = WinTextWrapping.Wrap,
            IsTextSelectionEnabled = true
        };
    }

    protected override void ConnectHandler(RichTextBlock platformView)
    {
        base.ConnectHandler(platformView);
        platformView.SizeChanged += OnPlatformViewSizeChanged;
        platformView.Loaded += OnPlatformViewLoaded;
        VirtualView.HtmlContentChanged += OnHtmlContentChanged;
        VirtualView.StyleChanged += OnStyleChanged;
    }

    protected override void DisconnectHandler(RichTextBlock platformView)
    {
        platformView.SizeChanged -= OnPlatformViewSizeChanged;
        platformView.Loaded -= OnPlatformViewLoaded;
        _horizontalRules.Clear();
        VirtualView.HtmlContentChanged -= OnHtmlContentChanged;
        VirtualView.StyleChanged -= OnStyleChanged;
        base.DisconnectHandler(platformView);
    }

    private void OnPlatformViewSizeChanged(object sender, SizeChangedEventArgs e) => UpdateHorizontalRuleWidths();
    private void OnPlatformViewLoaded(object sender, RoutedEventArgs e) => UpdateHorizontalRuleWidths();

    private void OnHtmlContentChanged(object? sender, EventArgs e) => UpdateContent();
    private void OnStyleChanged(object? sender, EventArgs e) => UpdateContent();

    private void UpdateContent()
    {
        if (PlatformView == null || VirtualView == null)
        {
            return;
        }

        PlatformView.Blocks.Clear();
        _horizontalRules.Clear();

        var html = VirtualView.HtmlContent;
        if (string.IsNullOrEmpty(html))
        {
            return;
        }

        try
        {
            // Parse HTML using HtmlAgilityPack
            var doc = new HtmlDocument();
            doc.LoadHtml(html);

            // EffectiveFontSize carries the FontFactor the other platforms
            // honor — a raw FontSize would leave factored views unscaled
            // here (#2461).
            var paragraph = new Paragraph
            {
                FontSize = VirtualView.EffectiveFontSize,
                LineHeight = VirtualView.EffectiveFontSize * VirtualView.LineHeight,
                TextAlignment = VirtualView.TextAlignment switch
                {
                    HtmlTextAlignment.Center => Microsoft.UI.Xaml.TextAlignment.Center,
                    HtmlTextAlignment.End => VirtualView.TextDirection == HtmlTextDirection.Rtl
                        ? Microsoft.UI.Xaml.TextAlignment.Left
                        : Microsoft.UI.Xaml.TextAlignment.Right,
                    HtmlTextAlignment.Justify => Microsoft.UI.Xaml.TextAlignment.Justify,
                    _ => VirtualView.TextDirection == HtmlTextDirection.Rtl
                        ? Microsoft.UI.Xaml.TextAlignment.Right
                        : Microsoft.UI.Xaml.TextAlignment.Left
                }
            };

            // Set flow direction for RTL
            if (VirtualView.TextDirection == HtmlTextDirection.Rtl)
            {
                PlatformView.FlowDirection = WinFlowDirection.RightToLeft;
            }
            else if (VirtualView.TextDirection == HtmlTextDirection.Ltr)
            {
                PlatformView.FlowDirection = WinFlowDirection.LeftToRight;
            }

            // Parse HTML nodes
            ParseNode(doc.DocumentNode, paragraph.Inlines);
            PlatformView.Blocks.Add(paragraph);
            UpdateHorizontalRuleWidths();
        }
#pragma warning disable S2221 // Deliberate failure boundary: HTML render failure falls back to plain text
        catch (Exception ex) //NOSONAR — HTML render failure falls back to plain text.
        {
#pragma warning restore S2221
            System.Diagnostics.Debug.WriteLine($"HtmlViewHandler Windows error: {ex.Message}");
            // Fallback to plain text
            var paragraph = new Paragraph { FontSize = VirtualView.EffectiveFontSize };
            paragraph.Inlines.Add(new Run { Text = html });
            PlatformView.Blocks.Add(paragraph);
        }
    }

    /// <summary>
    /// Routes a hyperlink click through the virtual view's LinkTapped event;
    /// only an unhandled tap opens the URL in the external browser.
    /// </summary>
    private void OnHyperlinkClicked(string href)
    {
        if (VirtualView?.DispatchLinkTapped(href).Handled == true)
        {
            return;
        }

        if (Uri.TryCreate(href, UriKind.Absolute, out var uri))
        {
            _ = Windows.System.Launcher.LaunchUriAsync(uri);
        }
    }

    private void ParseNode(HtmlNode node, InlineCollection inlines, bool inFootnotes = false)
    {
        foreach (var child in node.ChildNodes)
        {
            ParseChild(child, inlines, inFootnotes);
        }
    }

    /// <summary>A footnote item's leading <c>&lt;p&gt;</c> shares the marker's
    /// line (like the website's <c>p:first-child { display: inline }</c>);
    /// later paragraphs keep their normal block break (#2723).</summary>
    private void ParseListItemChildren(HtmlNode li, InlineCollection inlines, bool inFootnotes)
    {
        var firstElementPending = inFootnotes;
        foreach (var child in li.ChildNodes)
        {
            var isFirstParagraph = firstElementPending &&
                child.NodeType == HtmlNodeType.Element &&
                child.Name.Equals("p", StringComparison.OrdinalIgnoreCase);
            if (child.NodeType == HtmlNodeType.Element)
            {
                firstElementPending = false;
            }
            if (isFirstParagraph)
            {
                ParseNode(child, inlines, inFootnotes);
                continue;
            }
            ParseChild(child, inlines, inFootnotes);
        }
    }

    private void ParseChild(HtmlNode child, InlineCollection inlines, bool inFootnotes)
    {
        if (child.NodeType == HtmlNodeType.Text)
        {
            var text = System.Net.WebUtility.HtmlDecode(child.InnerText);
            if (!string.IsNullOrEmpty(text))
            {
                inlines.Add(new Run { Text = text });
            }
        }
        else if (child.NodeType == HtmlNodeType.Element)
        {
            var tagName = child.Name.ToUpperInvariant();
            switch (tagName)
            {
                case "H1":
                case "H2":
                case "H3":
                case "H4":
                case "H5":
                case "H6":
                    // Headers: bold, larger font, own line
                    if (inlines.Count > 0 && !EndsWithHorizontalRuleBreak(inlines))
                    {
                        inlines.Add(new LineBreak());
                        inlines.Add(new LineBreak()); // Extra spacing before header
                    }
                    var headerBold = new Bold();
                    var headerSpan = new WinSpan
                    {
                        FontSize = tagName switch
                        {
                            "H1" => VirtualView.EffectiveFontSize * (VirtualView.H1FontSizeMultiplier > 0 ? VirtualView.H1FontSizeMultiplier : 1.8),
                            "H2" => VirtualView.EffectiveFontSize * (VirtualView.H2FontSizeMultiplier > 0 ? VirtualView.H2FontSizeMultiplier : 1.5),
                            "H3" => VirtualView.EffectiveFontSize * (VirtualView.H3FontSizeMultiplier > 0 ? VirtualView.H3FontSizeMultiplier : 1.3),
                            "H4" => VirtualView.EffectiveFontSize * 1.15,
                            "H5" => VirtualView.EffectiveFontSize * 1.1,
                            _ => VirtualView.EffectiveFontSize * 1.05
                        }
                    };
                    ParseNode(child, headerSpan.Inlines, inFootnotes);
                    headerBold.Inlines.Add(headerSpan);
                    inlines.Add(headerBold);
                    inlines.Add(new LineBreak());
                    break;

                case "B":
                case "STRONG":
                    var bold = new Bold();
                    ParseNode(child, bold.Inlines, inFootnotes);
                    inlines.Add(bold);
                    break;

                case "I":
                case "EM":
                    var italic = new Italic();
                    ParseNode(child, italic.Inlines, inFootnotes);
                    inlines.Add(italic);
                    break;

                case "U":
                    var underline = new Underline();
                    ParseNode(child, underline.Inlines, inFootnotes);
                    inlines.Add(underline);
                    break;

                case "SUP":
                    /* RichTextBlock inlines carry no baseline shift and
                       Typography superscript needs a font 'sups' glyph
                       Hebrew lacks — host the run in a translated
                       TextBlock so the raise always paints (#2723). The
                       canonical reference is <sup><a> — a linked raised
                       run wears the accent brush like the generated note
                       markers do. */
                    var sup = RaisedTextBlock(ContainsLink(child) ? AccentBrush : null);
                    ParseNode(child, sup.Inlines, inFootnotes);
                    inlines.Add(new InlineUIContainer { Child = sup });
                    break;

                case "BR":
                    inlines.Add(new LineBreak());
                    break;

                case "HR":
                    /* RichTextBlock has no block-level inline object, so the
                       native Border rides in an InlineUIContainer. LineBreaks
                       only position the container line; no separator glyph or
                       placeholder text enters copied prose (#4083). */
                    if (inlines.Count > 0 && inlines[inlines.Count - 1] is not LineBreak)
                    {
                        inlines.Add(new LineBreak());
                    }
                    inlines.Add(new InlineUIContainer { Child = MakeHorizontalRule() });
                    inlines.Add(new LineBreak());
                    break;

                case "P":
                case "DIV":
                    // Add line break before block elements
                    if (inlines.Count > 0 && !EndsWithHorizontalRuleBreak(inlines))
                    {
                        inlines.Add(new LineBreak());
                    }
                    var pSpan = new WinSpan();
                    ParseNode(child, pSpan.Inlines, inFootnotes);
                    inlines.Add(pSpan);
                    inlines.Add(new LineBreak());
                    break;

                case "BLOCKQUOTE":
                    /* A hosted Border gives the quote the leading-edge bar —
                       right under RTL — matching the other platforms'
                       paragraph accent (#3443). It's a native element, so
                       nothing enters the copied or accessibility text. */
                    if (inlines.Count > 0 && !EndsWithHorizontalRuleBreak(inlines))
                    {
                        inlines.Add(new LineBreak());
                    }
                    inlines.Add(new InlineUIContainer { Child = MakeQuoteBlock(child, inFootnotes) });
                    inlines.Add(new LineBreak());
                    break;

                case "A":
                    var href = child.GetAttributeValue("href", string.Empty);
                    if (!string.IsNullOrEmpty(href))
                    {
                        var hyperlink = new Hyperlink();
                        // Route the tap through the virtual view's LinkTapped
                        // event; only an unhandled tap opens the browser.
                        hyperlink.Click += (_, _) => OnHyperlinkClicked(href);
                        ParseNode(child, hyperlink.Inlines, inFootnotes);
                        /* A TextBlock hosted in an InlineUIContainer does
                           not inherit the Hyperlink accent — recolor raised
                           references so they still read as links (#2723). */
                        AccentHostedText(hyperlink.Inlines);
                        inlines.Add(hyperlink);
                    }
                    else
                    {
                        ParseNode(child, inlines, inFootnotes);
                    }
                    break;

                case "SPAN":
                    var spanElement = new WinSpan();
                    ParseNode(child, spanElement.Inlines, inFootnotes);
                    inlines.Add(spanElement);
                    break;

                case "UL":
                case "OL":
                    if (inlines.Count > 0 && !EndsWithHorizontalRuleBreak(inlines))
                    {
                        inlines.Add(new LineBreak());
                    }
                    /* The innermost list owns the marker style — the
                       canonical footnotes list (class="footnotes")
                       generates its items' Hebrew letter markers. */
                    ParseNode(child, inlines, HasClass(child, "footnotes"));
                    break;

                case "LI":
                    inlines.Add(MakeListMarker(child, inFootnotes));
                    ParseListItemChildren(child, inlines, inFootnotes);
                    inlines.Add(new LineBreak());
                    break;

                case "VIDEO":
                case "AUDIO":
                case "SOURCE":
                    break;

                case "IMG":
                    // Skip images for now (RichTextBlock doesn't support inline images easily)
                    inlines.Add(new Run { Text = "[תמונה]" });
                    break;

                case "SCRIPT":
                case "STYLE":
                    break;

                default:
                    // For unknown tags, just process children
                    ParseNode(child, inlines, inFootnotes);
                    break;
            }
        }
    }

    /// <summary>Whether the current line input already ends at a horizontal
    /// rule's own break, so the next block does not add a duplicate one.</summary>
    private static bool EndsWithHorizontalRuleBreak(InlineCollection inlines) =>
        inlines.Count >= 2 &&
        inlines[inlines.Count - 1] is LineBreak &&
        inlines[inlines.Count - 2] is InlineUIContainer
        {
            Child: Microsoft.UI.Xaml.Controls.Border { Tag: string tag }
        } &&
        tag == HorizontalRuleTag;

    /// <summary>A thin native rule hosted inside the rich text. Its width is
    /// explicit because InlineUIContainer sizes to its child rather than the
    /// prose column; SizeChanged keeps it aligned with the view.</summary>
    private Microsoft.UI.Xaml.Controls.Border MakeHorizontalRule()
    {
        var gap = VirtualView.EffectiveFontSize * HorizontalRuleGapEm;
        var rule = new Microsoft.UI.Xaml.Controls.Border
        {
            Height = 1,
            Width = HorizontalRuleWidth(),
            Margin = new Microsoft.UI.Xaml.Thickness(0, gap, 0, gap),
            Background = AccentBrush,
            Opacity = 0.35,
            Tag = HorizontalRuleTag
        };
        _horizontalRules.Add(rule);
        return rule;
    }

    private double HorizontalRuleWidth()
    {
        var width = (PlatformView?.ActualWidth ?? 0) - 1;
        return double.IsFinite(width) && width > 0 ? width : 0;
    }

    private void UpdateHorizontalRuleWidths()
    {
        foreach (var rule in _horizontalRules)
        {
            rule.Width = HorizontalRuleWidth();
        }
    }

    /// <summary>Whether the subtree holds a live anchor — <c>&lt;sup&gt;</c>
    /// wrapped around a reference link paints the whole raised host in the
    /// accent brush, matching the generated note markers (#2723).</summary>
    private static bool ContainsLink(HtmlNode node) =>
        node.DescendantsAndSelf().Any(n =>
            n.NodeType == HtmlNodeType.Element &&
            n.Name.Equals("a", StringComparison.OrdinalIgnoreCase) &&
            !string.IsNullOrEmpty(n.GetAttributeValue("href", string.Empty)));

    /// <summary>Recolors raised runs nested in a hyperlink to the accent
    /// brush — hosted TextBlocks ignore the Hyperlink's own foreground.</summary>
    private static void AccentHostedText(InlineCollection inlines)
    {
        foreach (var inline in inlines)
        {
            if (inline is InlineUIContainer { Child: Microsoft.UI.Xaml.Controls.TextBlock hosted })
            {
                hosted.Foreground = AccentBrush;
            }
            else if (inline is WinSpan nested)
            {
                AccentHostedText(nested.Inlines);
            }
        }
    }

    /// <summary>Whether the element carries <paramref name="className"/> in
    /// its class list — e.g. the canonical <c>ol class="footnotes"</c>.</summary>
    private static bool HasClass(HtmlNode node, string className) =>
        node.GetAttributeValue("class", string.Empty)
            .Split(' ', StringSplitOptions.RemoveEmptyEntries)
            .Contains(className, StringComparer.OrdinalIgnoreCase);

    /// <summary>A compact, raised, accent-colored host matching the inline
    /// footnote reference: the generated marker letters in a footnotes list
    /// wear the same look as the reference sup (#2723). Ordinary items keep
    /// the plain bullet.</summary>
    private Inline MakeListMarker(HtmlNode li, bool footnote)
    {
        if (!footnote)
        {
            return new Run { Text = "• " };
        }
        /* The Hebrew letter travels in data-marker (TanahpediaFootnotes
           normalizes every markup generation), so the note's own number
           shows even for sparse numbering; lists authored without it fall
           back to the item's position like the shared renderer. */
        var marker = li.GetAttributeValue("data-marker", string.Empty);
        if (marker.Length == 0)
        {
            var number = 1;
            if (li.ParentNode != null)
            {
                foreach (var sibling in li.ParentNode.ChildNodes)
                {
                    if (sibling == li)
                    {
                        break;
                    }
                    if (sibling.Name.Equals("li", StringComparison.OrdinalIgnoreCase))
                    {
                        number++;
                    }
                }
            }
            marker = Helpers.GimatryHelper.ToLetters(number);
        }
        var host = RaisedTextBlock(AccentBrush);
        host.Inlines.Add(new Run { Text = $"{marker} " });
        return new InlineUIContainer { Child = host };
    }

    /// <summary>The translucent accent for the blockquote bar — the same
    /// brand-blue family the app text/link accents use.</summary>
    private static WinBrush QuoteAccentBrush =>
        new Microsoft.UI.Xaml.Media.SolidColorBrush(
            Microsoft.UI.ColorHelper.FromArgb(0x80, 0x15, 0x52, 0xAC));

    /// <summary>A bordered, inset host for &lt;blockquote&gt; content: the
    /// accent bar sits on the view's leading edge (right under RTL, left
    /// under LTR) with padding holding the text off it (#3443).</summary>
    private Microsoft.UI.Xaml.Controls.Border MakeQuoteBlock(HtmlNode node, bool inFootnotes)
    {
        var rtl = VirtualView.TextDirection == HtmlTextDirection.Rtl;
        /* RichTextBlock, not TextBlock: InlineUIContainer children (nested
           quotes, <sup> raised runs, generated footnote markers) only render
           inside a rich block's paragraph — TextBlock inlines can't host
           them (#3443). */
        var paragraph = new Paragraph();
        var text = new RichTextBlock
        {
            FontSize = VirtualView.EffectiveFontSize,
            FontFamily = PlatformView.FontFamily,
            Foreground = PlatformView.Foreground,
            TextWrapping = WinTextWrapping.Wrap,
            /* Hosted controls sit outside the outer RichTextBlock's own
               selection, so the quote needs its own — otherwise its text
               could no longer be copied (#3443). */
            IsTextSelectionEnabled = true
        };
        text.Blocks.Add(paragraph);
        ParseNode(node, paragraph.Inlines, inFootnotes);
        return new Microsoft.UI.Xaml.Controls.Border
        {
            BorderThickness = rtl
                ? new Microsoft.UI.Xaml.Thickness(0, 0, 3, 0)
                : new Microsoft.UI.Xaml.Thickness(3, 0, 0, 0),
            BorderBrush = QuoteAccentBrush,
            Padding = rtl
                ? new Microsoft.UI.Xaml.Thickness(0, 2, 12, 2)
                : new Microsoft.UI.Xaml.Thickness(12, 2, 0, 2),
            Margin = new Microsoft.UI.Xaml.Thickness(0, 4, 0, 4),
            Child = text
        };
    }

    /// <summary>A TextBlock hosted inline, shrunk and lifted off the text
    /// baseline — the deterministic superscript for inline references and
    /// generated note markers alike.</summary>
    private Microsoft.UI.Xaml.Controls.TextBlock RaisedTextBlock(WinBrush? foreground = null)
    {
        var size = VirtualView.EffectiveFontSize * ScriptScale;
        return new Microsoft.UI.Xaml.Controls.TextBlock
        {
            FontSize = size,
            Foreground = foreground ?? PlatformView.Foreground,
            FontFamily = PlatformView.FontFamily,
            RenderTransform = new TranslateTransform { Y = -(VirtualView.EffectiveFontSize * ScriptRaise) }
        };
    }

    private static void MapHtmlContent(HtmlViewHandler handler, HtmlView view)
        => handler.UpdateContent();

    private static void MapTextColor(HtmlViewHandler handler, HtmlView view)
    {
        if (view.TextColor is { } color)
        {
            handler.PlatformView.Foreground = color.ToPlatform();
        }
        else if (handler.PlatformView.ReadLocalValue(RichTextBlock.ForegroundProperty) != DependencyProperty.UnsetValue)
        {
            handler.PlatformView.ClearValue(RichTextBlock.ForegroundProperty);
        }
        else
        {
            return;
        }

        // Hosted quote and raised text controls copy the document foreground.
        handler.UpdateContent();
    }

    private static void MapFontSize(HtmlViewHandler handler, HtmlView view)
        => handler.UpdateContent();

    private static void MapFontFactor(HtmlViewHandler handler, HtmlView view)
        => handler.UpdateContent();

    private static void MapTextAlignment(HtmlViewHandler handler, HtmlView view)
        => handler.UpdateContent();

    private static void MapTextDirection(HtmlViewHandler handler, HtmlView view)
        => handler.UpdateContent();

    private static void MapLineHeight(HtmlViewHandler handler, HtmlView view)
        => handler.UpdateContent();

    private static void MapHeaderStyles(HtmlViewHandler handler, HtmlView view)
        => handler.UpdateContent();
}
