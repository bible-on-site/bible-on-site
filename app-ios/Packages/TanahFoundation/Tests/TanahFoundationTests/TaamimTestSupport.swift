import TanahFeatureState

func makeTaamimReadingUnit(pasuk: Int, startingAt segmentIndex: Int? = nil) -> ReadingUnit {
    ReadingUnit(
        unitID: 1, slug: "yitro", seferID: 2, seferName: "שמות", order: 1, heading: "יתרו", closingBreak: nil,
        ranges: [
            ScriptureRange(
                start: ScriptureCoordinate(perekID: 70, pasuk: pasuk, segmentIndex: segmentIndex),
                end: ScriptureCoordinate(perekID: 70, pasuk: pasuk)
            )
        ],
        auxiliaryReadings: []
    )
}
