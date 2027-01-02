/// Coalesces adjacent scripture feature ranges when the wider range cannot switch a mark that
/// must keep its ordinary glyph. Offsets are Swift grapheme offsets, matching `NiqqudReading`.
public enum NiqqudFeatureMerger {
    private static let sheva: UInt8 = 1
    private static let dagesh: UInt8 = 2
    private static let pashtaPair: UInt8 = 4

    private struct Run {
        var start: Int
        var end: Int
        var mask: UInt8
    }

    public static func merge(text: String, features: [Int: UInt8]) -> [Int: UInt8] {
        guard features.count > 1 else {
            return features
        }
        let targets = targetMasks(text: text)
        guard let runs = featureRuns(features: features, characterCount: targets.count), runs.count > 1 else {
            return features
        }
        let mergedRuns = mergeRuns(runs, targets: targets)
        guard mergedRuns.count < runs.count else {
            return features
        }
        return expandedFeatures(original: features, runs: mergedRuns)
    }

    private static func targetMasks(text: String) -> [UInt8] {
        var targets: [UInt8] = []
        for character in text {
            var mask: UInt8 = 0
            for scalar in character.unicodeScalars {
                switch scalar.value {
                case 0x05B0: mask |= sheva
                case 0x05BC: mask |= dagesh
                case 0x05A8, 0x0599: mask |= pashtaPair
                default: break
                }
            }
            targets.append(mask)
        }
        return targets
    }

    private static func featureRuns(features: [Int: UInt8], characterCount: Int) -> [Run]? {
        var runs: [Run] = []
        for (offset, mask) in features.sorted(by: { $0.key < $1.key }) {
            guard offset >= 0, offset < characterCount, mask != 0, mask & 7 == mask else {
                return nil
            }
            if let last = runs.indices.last, runs[last].mask == mask, runs[last].end == offset {
                runs[last].end = offset + 1
            } else {
                runs.append(Run(start: offset, end: offset + 1, mask: mask))
            }
        }
        return runs
    }

    private static func mergeRuns(_ runs: [Run], targets: [UInt8]) -> [Run] {
        var merged: [Run] = []
        var active = runs[0]
        var activeForbidden = forbiddenMask(active, targets: targets)
        for run in runs.dropFirst() {
            let featureForbidden = forbiddenMask(run, targets: targets)
            let gapForbidden = targetMask(targets, start: active.end, end: run.start)
            let candidateMask = active.mask | run.mask
            let candidateForbidden = activeForbidden | gapForbidden | featureForbidden
            if candidateMask & candidateForbidden == 0 {
                active.end = run.end
                active.mask = candidateMask
                activeForbidden = candidateForbidden
            } else {
                merged.append(active)
                active = run
                activeForbidden = featureForbidden
            }
        }
        merged.append(active)
        return merged
    }

    private static func forbiddenMask(_ run: Run, targets: [UInt8]) -> UInt8 {
        targetMask(targets, start: run.start, end: run.end) & ~run.mask
    }

    private static func targetMask(_ targets: [UInt8], start: Int, end: Int) -> UInt8 {
        var mask: UInt8 = 0
        for offset in start..<end {
            mask |= targets[offset]
        }
        return mask
    }

    private static func expandedFeatures(original: [Int: UInt8], runs: [Run]) -> [Int: UInt8] {
        var result = original
        for run in runs {
            for offset in run.start..<run.end {
                result[offset] = run.mask
            }
        }
        return result
    }
}
