import CoreGraphics

/// Chooses the pasuk whose row owns the top reading edge from the frames
/// currently realized by the scroll view. Rows above the viewport can remain
/// realized by lazy layout; if none intersects the edge, the first upcoming row wins.
public enum ReaderScrollAnchorPolicy {
    public static func currentPasuk(frames: [Int: CGRect]) -> Int? {
        let visible = frames.filter { $0.value.maxY > 0 }
        if let current = visible.filter({ $0.value.minY <= 0 }).max(by: { $0.value.minY < $1.value.minY }) {
            return current.key
        }
        return visible.min(by: { $0.value.minY < $1.value.minY })?.key
    }
}
