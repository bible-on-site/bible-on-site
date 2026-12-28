import Combine

@MainActor
public final class ReaderRecitationSelection: ObservableObject {
    @Published public var pesukim: Set<Int>?

    public init() {}

    public func toggle(recitation: ReaderRecitationController) {
        if pesukim == nil {
            pesukim = []
        } else {
            pesukim = nil
            if case .selection = recitation.mode { recitation.stop() }
        }
    }
}
