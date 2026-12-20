using System.Globalization;
using BibleOnSite.Models;

namespace BibleOnSite.Helpers;

/// <summary>
/// One rendered inline-commentary block on the reading axis: all notes of one
/// perush under one pasuk, word-weighted by the stored note metrics.
/// </summary>
public sealed record PerushProgressBlock(int PasukNum, int PerushId, int WordCount, int CumulativeWords);

/// <summary>
/// Projects stored per-note commentary counts onto the native inline reader.
/// The stored rows validate each perush independently, then aggregate to the
/// same perush/pasuk blocks the reader renders. Any unknown, corrupt, or
/// incomplete selected perush collapses the whole projection to empty rather
/// than painting partial progress as if it were complete (issue #2607).
/// </summary>
public static class PerushProgressUnits
{
    /// <summary>
    /// Builds the flattened inline-commentary axis in visual reading order:
    /// pasuk rows in chapter order, then the pasuk's selected perushim in the
    /// same catalog order used by <c>PerushNoteChapter.GetDisplays</c>.
    /// </summary>
    public static IReadOnlyList<PerushProgressBlock> ForInlineScroller(
        IReadOnlyList<Pasuk>? pasukim,
        IReadOnlyList<Perush> selectedPerushim,
        IReadOnlyDictionary<int, IReadOnlyList<ReadingProgressUnit>> noteUnitsByPerush,
        out int totalWords)
    {
        totalWords = 0;
        if (pasukim is not { Count: > 0 } || selectedPerushim.Count == 0)
        {
            return [];
        }

        var chapterPasukim = pasukim.Select(pasuk => pasuk.PasukNum).ToHashSet();
        var wordsByBlock = new Dictionary<(int PasukNum, int PerushId), int>();
        foreach (var perush in selectedPerushim)
        {
            if (perush.ReadingMetric?.WordCount is not { } expectedWords || expectedWords < 0)
            {
                return [];
            }
            noteUnitsByPerush.TryGetValue(perush.Id, out var storedUnits);
            if (!ValidateAndGroupPerushUnits(perush.Id, storedUnits ?? [], expectedWords,
                    chapterPasukim, wordsByBlock))
            {
                return [];
            }
        }

        var cumulativeWords = 0;
        var blocks = new List<PerushProgressBlock>();
        var selectedPerushIds = selectedPerushim.Select(perush => perush.Id).ToList();
        foreach (var pasukNum in pasukim.Select(pasuk => pasuk.PasukNum))
        {
            foreach (var perushId in selectedPerushIds)
            {
                var wordCount = wordsByBlock.GetValueOrDefault((pasukNum, perushId));
                if (wordCount == 0)
                {
                    continue;
                }
                cumulativeWords += wordCount;
                blocks.Add(new PerushProgressBlock(pasukNum, perushId, wordCount, cumulativeWords));
            }
        }

        totalWords = cumulativeWords;
        return blocks;
    }

    /// <summary>
    /// Maps the first visible pasuk plus the measured per-block shares inside
    /// that row onto the stored word axis. Earlier pasukim count in full;
    /// later pasukim count not at all. A missing share stays at the row
    /// boundary rather than fabricating progress.
    /// </summary>
    public static double Fraction(
        IReadOnlyList<PerushProgressBlock> blocks,
        int totalWords,
        int anchorPasukNum,
        IReadOnlyDictionary<int, double>? anchorBlockFractions,
        bool contentEndVisible)
    {
        if (totalWords <= 0)
        {
            return 0;
        }
        if (contentEndVisible)
        {
            return 1;
        }

        double passedWords = 0;
        foreach (var block in blocks)
        {
            if (block.PasukNum < anchorPasukNum)
            {
                passedWords += block.WordCount;
                continue;
            }
            if (block.PasukNum > anchorPasukNum)
            {
                break;
            }
            if (anchorBlockFractions?.TryGetValue(block.PerushId, out var fraction) == true)
            {
                passedWords += block.WordCount * Math.Clamp(fraction, 0, 1);
            }
        }
        return Math.Clamp(passedWords / totalWords, 0, 1);
    }

    private static bool ValidateAndGroupPerushUnits(
        int perushId,
        IReadOnlyList<ReadingProgressUnit> noteUnits,
        int expectedWords,
        HashSet<int> chapterPasukim,
        IDictionary<(int PasukNum, int PerushId), int> wordsByBlock)
    {
        var perushWords = 0;
        var lastPasukNum = 0;
        var lastNoteIndex = -1;
        foreach (var unit in noteUnits)
        {
            if (unit.WordCount < 0 ||
                !TryReadNoteKey(unit.Key, out var pasukNum, out var noteIndex) ||
                !chapterPasukim.Contains(pasukNum) ||
                pasukNum < lastPasukNum ||
                (pasukNum == lastPasukNum && noteIndex <= lastNoteIndex))
            {
                return false;
            }

            perushWords += unit.WordCount;
            if (unit.CumulativeWords != perushWords)
            {
                return false;
            }

            var key = (pasukNum, perushId);
            wordsByBlock.TryGetValue(key, out var blockWords);
            wordsByBlock[key] = blockWords + unit.WordCount;
            lastPasukNum = pasukNum;
            lastNoteIndex = noteIndex;
        }

        return perushWords == expectedWords;
    }

    private static bool TryReadNoteKey(string key, out int pasukNum, out int noteIndex)
    {
        pasukNum = 0;
        noteIndex = -1;
        var separator = key.IndexOf(':', StringComparison.Ordinal);
        return separator > 0 && separator < key.Length - 1 &&
            int.TryParse(key.AsSpan(0, separator), NumberStyles.Integer, CultureInfo.InvariantCulture, out pasukNum) &&
            int.TryParse(key.AsSpan(separator + 1), NumberStyles.Integer, CultureInfo.InvariantCulture, out noteIndex) &&
            pasukNum > 0 && noteIndex >= 0;
    }
}
