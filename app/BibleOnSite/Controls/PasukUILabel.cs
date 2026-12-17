#if IOS || MACCATALYST
using CoreGraphics;
using CoreText;
using Foundation;
using Microsoft.Maui.Platform;
using UIKit;

namespace BibleOnSite.Controls;

/// <summary>
/// The platform view behind <see cref="PasukTextLabel"/> on iOS/Mac Catalyst.
/// UILabel can anchor the last justified line to the app language even
/// when the paragraph explicitly specifies RTL (#3380). TextKit handles
/// unspaced and truncated text. Core Text positions the individual lines
/// of spaced, justified scripture. Both paths preserve the original text,
/// span offsets and the active recitation word's background.
/// </summary>
public sealed class PasukUILabel : MauiLabel
{
    private WeakReference<PasukTextLabel>? _wordTarget;

    internal void BindWordTaps(PasukTextLabel label)
    {
        // Only focused verses with aligned audio need word geometry.
        _wordTarget = label.FormattedText?.Spans.Any(s => s.GestureRecognizers.Count > 0) == true
            ? new WeakReference<PasukTextLabel>(label)
            : null;
    }

    public override void DrawText(CGRect rect)
    {
        PasukTextLabel? target = null;
        _wordTarget?.TryGetTarget(out target);
        target?.ClearRenderedWords();
        if (AttributedText is not { Length: > 0 } attributed)
        {
            base.DrawText(rect);
            return;
        }

        // The same TextInsets flip MauiLabel applies before UILabel's draw; the
        // pasuk style never sets a non-center vertical alignment, which is the
        // only other adjustment MauiLabel.DrawText makes to the text rect.
        var insets = TextInsets;
        if (EffectiveUserInterfaceLayoutDirection == UIUserInterfaceLayoutDirection.RightToLeft)
        {
            insets = new UIEdgeInsets(insets.Top, insets.Right, insets.Bottom, insets.Left);
        }
        rect = insets.InsetRect(rect);

        if (Lines <= 0 &&
            attributed.GetAttribute(UIStringAttributeKey.KerningAdjustment, 0, out _) is NSNumber { DoubleValue: > 0 } &&
            attributed.GetAttribute(UIStringAttributeKey.ParagraphStyle, 0, out _) is NSParagraphStyle
            {
                Alignment: UITextAlignment.Justified,
                BaseWritingDirection: NSWritingDirection.RightToLeft,
            } && DrawSpacedParagraph(attributed, rect, target))
        {
            return;
        }

        using var textStorage = new NSTextStorage();
        textStorage.SetString(attributed);
        using var layoutManager = new NSLayoutManager
        {
            // Same typesetter convention as MAUI's span hit-testing (#36505):
            // on iOS 16+ font leading must be disabled to match the metrics
            // CoreText actually renders with.
            UsesFontLeading = !OperatingSystem.IsIOSVersionAtLeast(16),
        };
        using var textContainer = new NSTextContainer
        {
            // Lines == 0 leaves the label's own measure as the only height
            // bound, matching how UILabel draws every wrapped line.
            Size = new CGSize(rect.Width, Lines == 0 ? nfloat.MaxValue : rect.Height),
            LineFragmentPadding = 0,
            LineBreakMode = LineBreakMode,
            MaximumNumberOfLines = (nuint)nint.Max(Lines, 0),
        };
        textStorage.AddLayoutManager(layoutManager);
        layoutManager.AddTextContainer(textContainer);
        layoutManager.EnsureLayoutForTextContainer(textContainer);
        var glyphRange = layoutManager.GetGlyphRange(textContainer);
        // DrawGlyphs covers glyphs, attachments and decorations only — span
        // backgrounds (the active recitation word's tint) need the layout
        // manager's separate background pass, in the same order UITextView uses.
        layoutManager.DrawBackground(glyphRange, rect.Location);
        layoutManager.DrawGlyphs(glyphRange, rect.Location);
    }

    private static bool DrawSpacedParagraph(NSAttributedString text, CGRect rect, PasukTextLabel? target)
    {
        // NSLayoutManager can place the last RTL line over its predecessor
        // when both justification and nonzero letter spacing are active.
        // Use Core Text's line origins and the original attributed ranges
        // for glyphs and recitation highlights, without inserting breaks.
        if (rect.Width <= 0 || UIGraphics.GetCurrentContext() is not { } context)
        {
            return false;
        }

        using var setter = new CTFramesetter(text);
        var range = new NSRange(0, text.Length);
        var size = setter.SuggestFrameSize(range, null, new CGSize(rect.Width, nfloat.MaxValue), out _);
        var height = Math.Ceiling((double)size.Height) + 1;
        using var path = new CGPath();
        path.AddRect(new CGRect(0, 0, (double)rect.Width, height));
        using var frame = setter.GetFrame(range, path, null);
        if (frame is null || frame.GetVisibleStringRange().Length < text.Length)
        {
            return false;
        }

        var lines = frame.GetLines();
        var oldMatrix = context.TextMatrix;
        var oldPosition = context.TextPosition;
        context.SaveState();
        try
        {
            var origins = new CGPoint[lines.Length];
            frame.GetLineOrigins(new NSRange(0, 0), origins);
            context.TextMatrix = CGAffineTransform.MakeIdentity();
            context.TranslateCTM(rect.X, rect.Y + (nfloat)height);
            context.ScaleCTM(1, -1);
            for (var i = 0; i < lines.Length; i++)
            {
                var line = lines[i];
                // Resolve the short line against the RTL leading edge even
                // when the app's preferred language is left-to-right.
                var x = i == lines.Length - 1
                    ? line.GetPenOffsetForFlush(1, rect.Width)
                    : (double)origins[i].X;
                var origin = new CGPoint(x, (double)origins[i].Y);
                if (target is not null)
                {
                    line.GetTypographicBounds(out var ascent, out var descent, out _);
                    // The native context is flipped. Gesture locations are
                    // in the label's unflipped, inset-inclusive coordinate system.
                    var topLeft = new Microsoft.Maui.Graphics.Point((double)rect.X + x,
                        (double)rect.Y + height - (double)origin.Y - (double)ascent);
                    target.AddRenderedLine((int)line.StringRange.Location, (int)line.StringRange.Length,
                        topLeft, (double)(ascent + descent), index => (double)line.GetOffsetForStringIndex(index, out _));
                }
                DrawHighlights(context, text, line, origin);
                context.TextPosition = origin;
                line.Draw(context);
            }
        }
        finally
        {
            context.RestoreState();
            context.TextMatrix = oldMatrix;
            context.TextPosition = oldPosition;
            foreach (var line in lines) { line.Dispose(); }
        }
        return lines.Length != 0;
    }

    private static void DrawHighlights(CGContext context, NSAttributedString text, CTLine line, CGPoint origin)
    {
        // CTLine draws the glyphs but does not paint UIKit's background color.
        var range = line.StringRange;
        var end = (int)(range.Location + range.Length);
        for (var start = (int)range.Location; start < end;)
        {
            var color = text.GetAttribute(UIStringAttributeKey.BackgroundColor, start, out var run);
            var next = Math.Min(end, (int)(run.Location + run.Length));
            if (next <= start)
            {
                break;
            }
            if (color is UIColor background)
            {
                var left = (double)line.GetOffsetForStringIndex(start, out _);
                var right = (double)line.GetOffsetForStringIndex(next, out _);
                line.GetTypographicBounds(out var ascent, out var descent, out _);
                context.SaveState();
                try
                {
                    context.SetFillColor(background.CGColor);
                    context.FillRect(new CGRect((double)origin.X + Math.Min(left, right),
                        (double)origin.Y - (double)descent, Math.Abs(right - left), (double)(ascent + descent)));
                }
                finally
                {
                    context.RestoreState();
                }
            }
            start = next;
        }
    }
}
#endif
