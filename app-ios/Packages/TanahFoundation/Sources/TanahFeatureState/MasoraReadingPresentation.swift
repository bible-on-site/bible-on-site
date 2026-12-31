import Foundation

/// One rendered masora row. `perekID` and `pasukNumber` stay canonical for
/// future commentary joins, while `position` is the unit-local continuous
/// ordinal shown instead of chapter pasuk numbering.
public struct MasoraPasukRow: Equatable, Identifiable, Sendable {
    public let key: String
    public let anchor: Int
    public let perekID: Int
    public let pasukNumber: Int
    public let position: Int
    public let positionMarker: String
    let display: PasukDisplayText
    public let clipStartIndex: Int
    public let clipEndIndex: Int

    public var id: String {
        key
    }

    public var text: String {
        display.canonical
    }

    public func displayText(preferences: ShellPreferenceSnapshot) -> String {
        reading(preferences: preferences).text
    }

    public func reading(preferences: ShellPreferenceSnapshot) -> NiqqudReading {
        display.formatted(preferences: preferences, verse: (perekID, pasukNumber))
    }
}

/// Segment-accurate masora text assembly. Unlike the first parasha slice,
/// boundary pesukim are clipped to inclusive canonical segment indexes and
/// interior perakim remain whole.
public enum MasoraUnitTextFactory {
    public static func requiredPerekIDs(for unit: ReadingUnit) -> [Int] {
        ReadingRangeSlicing.distinctPerekIDs(for: unit.ranges)
    }

    public static func rows(
        for unit: ReadingUnit,
        pesukimByPerek: [Int: [SegmentedPerekPasuk]]
    ) -> [MasoraPasukRow] {
        var rows: [MasoraPasukRow] = []
        var sliceOrdinal = 0
        var nextPosition = 1
        for range in unit.ranges {
            for slice in ReadingRangeSlicing.perekSlices(for: range) {
                let pesukim = pesukimByPerek[slice.perekID] ?? []
                var pesukimByNumber: [Int: SegmentedPerekPasuk] = [:]
                for pasuk in pesukim {
                    pesukimByNumber[pasuk.number] = pasuk
                }
                let lastAvailablePasuk = pesukim.map(\.number).max() ?? 0
                let firstPasuk = max(slice.startPasuk, 1)
                let lastPasuk = min(slice.endPasuk, lastAvailablePasuk)
                if firstPasuk <= lastPasuk {
                    for pasukNumber in firstPasuk...lastPasuk {
                        defer {
                            nextPosition += 1
                        }
                        guard let pasuk = pesukimByNumber[pasukNumber],
                            let row = makeRow(
                                pasuk: pasuk,
                                slice: slice,
                                sliceOrdinal: sliceOrdinal,
                                position: nextPosition
                            )
                        else {
                            continue
                        }
                        rows.append(row)
                    }
                }
                sliceOrdinal += 1
            }
        }
        return rows
    }

    private static func makeRow(
        pasuk: SegmentedPerekPasuk,
        slice: ReadingPerekSlice,
        sliceOrdinal: Int,
        position: Int
    ) -> MasoraPasukRow? {
        let segmentCount = pasuk.segments.count
        guard segmentCount > 0 else {
            return nil
        }
        let requestedStart = pasuk.number == slice.startPasuk ? slice.startSegmentIndex : nil
        let requestedEnd = pasuk.number == slice.endPasuk ? slice.endSegmentIndex : nil
        if let requestedStart, requestedStart >= segmentCount {
            return nil
        }
        if let requestedEnd, requestedEnd >= segmentCount {
            return nil
        }
        let startIndex = max(requestedStart ?? 0, 0)
        let endIndex = min(requestedEnd ?? segmentCount - 1, segmentCount - 1)
        guard startIndex < segmentCount, startIndex <= endIndex else {
            return nil
        }
        let display = PasukDisplayText(perekID: slice.perekID) { mode in
            displayText(
                for: pasuk.segments[startIndex...endIndex], perekID: slice.perekID, pasuk: pasuk.number, mode: mode
            )
        }
        guard !display.canonical.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return nil
        }
        let startsMidVerse = startIndex > 0
        let endsMidVerse = endIndex < segmentCount - 1
        let suffix: String
        switch (startsMidVerse, endsMidVerse) {
        case (true, true):
            suffix = " (קטע)"
        case (true, false):
            suffix = " (התחלה)"
        case (false, true):
            suffix = " (סיום)"
        case (false, false):
            suffix = ""
        }
        return MasoraPasukRow(
            key: "masora-\(sliceOrdinal)-\(pasuk.number)",
            anchor: position,
            perekID: slice.perekID,
            pasukNumber: pasuk.number,
            position: position,
            positionMarker: HebrewNumerals.letters(for: position) + suffix,
            display: display,
            clipStartIndex: startIndex,
            clipEndIndex: endIndex
        )
    }

    private static func displayText(
        for segments: ArraySlice<TanahPasukSegment>, perekID: Int, pasuk: Int, mode: TaamimMode
    ) -> NiqqudReading {
        var result = NiqqudReading()
        var suppressSpace = true
        for index in segments.indices {
            let segment = segments[index]
            var token: NiqqudReading
            var endsInMaqaf = false
            switch segment.type {
            case .ktiv:
                token = NiqqudReading(segment.value)
                endsInMaqaf = segment.value.hasSuffix("\u{05BE}")
            case .qri:
                let value = TaamimVariants.reading(
                    perekID: perekID, pasuk: pasuk, segmentIndex: index + 1, canonical: segment.value, mode: mode
                )
                endsInMaqaf = value.text.hasSuffix("\u{05BE}")
                if segment.pairedOffset != nil {
                    token = NiqqudReading("(קְרִי: ")
                    token.append(value)
                    token.append(NiqqudReading(")"))
                } else {
                    token = value
                }
            case .ptuha:
                token = NiqqudReading("{פ}")
            case .stuma:
                token = NiqqudReading("{ס}")
            }
            guard !token.text.isEmpty else { continue }
            if !suppressSpace || (!result.text.isEmpty && (segment.type == .ptuha || segment.type == .stuma)) {
                result.append(NiqqudReading(" "))
            }
            result.append(token)
            suppressSpace = endsInMaqaf
        }
        return result
    }
}
