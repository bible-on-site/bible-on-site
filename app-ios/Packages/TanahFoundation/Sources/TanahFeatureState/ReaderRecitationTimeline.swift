import Foundation

public enum ReaderRecitationMode: Equatable {
    case chapter
    case preview(Int)
    case selection(Set<Int>)

    public var isPreview: Bool {
        if case .preview = self { return true }
        return false
    }
}

struct ReaderRecitationClip {
    let startMs: Double
    let endMs: Double
    let nextStartMs: Double?
    let wordIndices: Range<Int>

    func playbackEnd(pauseMs: Int, mode: ReaderRecitationMode) -> Double {
        if pauseMs == -1, mode == .chapter, let nextStartMs { return nextStartMs }
        return endMs
    }
}

extension RecitationTrack {
    func clips(for mode: ReaderRecitationMode) -> [ReaderRecitationClip] {
        guard !words.isEmpty else {
            return mode == .chapter
                ? [ReaderRecitationClip(startMs: 0, endMs: durationMs, nextStartMs: nil, wordIndices: 0..<0)]
                : []
        }
        var clips: [ReaderRecitationClip] = []
        var start = words.startIndex
        while start < words.endIndex {
            let pasuk = words[start].pasuk
            let end = (start..<words.endIndex).first { words[$0].pasuk != pasuk } ?? words.endIndex
            if includes(pasuk, mode: mode), let startMs = words[start].startMs, let endMs = words[end - 1].endMs {
                clips.append(
                    ReaderRecitationClip(
                        startMs: mode == .chapter && start == 0 ? 0 : startMs,
                        endMs: mode == .chapter && end == words.endIndex ? durationMs : endMs,
                        nextStartMs: end < words.endIndex ? words[end].startMs : nil,
                        wordIndices: start..<end
                    ))
            }
            start = end
        }
        return clips
    }

    private func includes(_ pasuk: Int, mode: ReaderRecitationMode) -> Bool {
        switch mode {
        case .chapter: return true
        case .preview(let selected): return pasuk == selected
        case .selection(let selected): return selected.contains(pasuk)
        }
    }
}
