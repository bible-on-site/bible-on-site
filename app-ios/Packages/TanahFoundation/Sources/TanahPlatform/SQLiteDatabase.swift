import Foundation
import SQLite3

public enum SQLiteOpenMode: Equatable, Sendable {
    case readOnly
    case readWriteCreate
}

public enum SQLiteValue: Equatable, Sendable {
    case null
    case integer(Int64)
    case double(Double)
    case text(String)
    case blob(Data)
}

public struct SQLiteRow: Equatable, Sendable {
    public let values: [String: SQLiteValue]

    public init(values: [String: SQLiteValue]) {
        self.values = values
    }

    public subscript(column: String) -> SQLiteValue? {
        values[column]
    }
}

public enum SQLiteDatabaseError: Error, Equatable, Sendable {
    case openFailed(path: String, code: Int32, message: String)
    case prepareFailed(code: Int32, message: String)
    case invalidParameter(index: Int, reason: String)
    case bindFailed(index: Int, code: Int32, message: String)
    case stepFailed(code: Int32, message: String)
    case columnConversionFailed(column: String, code: Int32, message: String)
    case invalidTextEncoding(column: String)
    case multipleStatementsUnsupported
    case closed
}

private final class SQLiteNativeHandle: @unchecked Sendable {
    var value: OpaquePointer?

    func close() {
        guard let value else {
            return
        }
        sqlite3_close_v2(value)
        self.value = nil
    }
}

/// Serialized host-testable SQLite edge. Production feature services open the
/// bundled content read-only; write/create mode exists so tests can build
/// deterministic fixture databases without copying production snapshots.
private typealias SQLiteBlobBinder = (
    OpaquePointer?,
    Int32,
    UnsafeRawPointer?,
    Int32,
    (@convention(c) (UnsafeMutableRawPointer?) -> Void)?
) -> Int32

public actor SQLiteDatabase {
    private let nativeHandle = SQLiteNativeHandle()

    public init(path: URL, mode: SQLiteOpenMode = .readOnly) throws {
        var openedHandle: OpaquePointer?
        let flags: Int32
        switch mode {
        case .readOnly:
            flags = SQLITE_OPEN_READONLY | SQLITE_OPEN_FULLMUTEX
        case .readWriteCreate:
            flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
        }

        let result = sqlite3_open_v2(path.path, &openedHandle, flags, nil)
        if result != SQLITE_OK {
            let message = Self.message(handle: openedHandle)
            if openedHandle != nil {
                sqlite3_close_v2(openedHandle)
            }
            throw SQLiteDatabaseError.openFailed(path: path.path, code: result, message: message)
        }
        nativeHandle.value = openedHandle
    }

    deinit {
        nativeHandle.close()
    }

    public func close() {
        nativeHandle.close()
    }

    /// Executes one statement and discards any rows it returns.
    public func execute(_ sql: String, parameters: [SQLiteValue] = []) throws {
        _ = try query(sql, parameters: parameters)
    }

    /// Runs one parameterized statement. Row keys are SQLite's exact result
    /// column names, so queries with duplicate names must alias their columns.
    public func query(_ sql: String, parameters: [SQLiteValue] = []) throws -> [SQLiteRow] {
        guard let handle = nativeHandle.value else {
            throw SQLiteDatabaseError.closed
        }

        // sqlite3_prepare_v2's tail pointer addresses the input C string, so
        // keep that buffer alive until the multi-statement check completes.
        return try sql.withCString { sqlCString in
            var statement: OpaquePointer?
            var tail: UnsafePointer<CChar>?
            let prepareResult = sqlite3_prepare_v2(handle, sqlCString, -1, &statement, &tail)
            guard prepareResult == SQLITE_OK, let statement else {
                throw SQLiteDatabaseError.prepareFailed(
                    code: prepareResult,
                    message: Self.message(handle: handle)
                )
            }

            if let tail,
                !String(cString: tail).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            {
                sqlite3_finalize(statement)
                throw SQLiteDatabaseError.multipleStatementsUnsupported
            }

            var allocations = [UnsafeMutableRawPointer]()
            defer {
                sqlite3_finalize(statement)
                for allocation in allocations {
                    allocation.deallocate()
                }
            }

            for (offset, parameter) in parameters.enumerated() {
                let index = Int32(offset + 1)
                try bind(parameter, at: index, to: statement, handle: handle, allocations: &allocations)
            }

            return try readRows(statement: statement, handle: handle)
        }
    }

    private func readRows(statement: OpaquePointer, handle: OpaquePointer) throws -> [SQLiteRow] {
        var rows = [SQLiteRow]()
        while true {
            let stepResult = sqlite3_step(statement)
            if stepResult == SQLITE_DONE {
                return rows
            }
            guard stepResult == SQLITE_ROW else {
                throw SQLiteDatabaseError.stepFailed(
                    code: stepResult,
                    message: Self.message(handle: handle)
                )
            }

            let columnCount = sqlite3_column_count(statement)
            var values = [String: SQLiteValue]()
            values.reserveCapacity(Int(columnCount))
            for columnIndex in 0..<columnCount {
                let name = sqlite3_column_name(statement, columnIndex).map(String.init(cString:)) ?? ""
                values[name] = try columnValue(
                    statement: statement,
                    columnIndex: columnIndex,
                    columnName: name,
                    handle: handle
                )
            }
            rows.append(SQLiteRow(values: values))
        }
    }

    private func bind(
        _ value: SQLiteValue,
        at index: Int32,
        to statement: OpaquePointer,
        handle: OpaquePointer,
        allocations: inout [UnsafeMutableRawPointer]
    ) throws {
        let result: Int32
        switch value {
        case .null:
            result = sqlite3_bind_null(statement, index)
        case .integer(let value):
            result = sqlite3_bind_int64(statement, index, value)
        case .double(let value):
            result = sqlite3_bind_double(statement, index, value)
        case .text(let value):
            result = try bindBytes(
                Array(value.utf8),
                at: index,
                to: statement,
                allocations: &allocations,
                binder: { statement, index, bytes, length, destructor in
                    sqlite3_bind_text(
                        statement,
                        index,
                        bytes?.assumingMemoryBound(to: CChar.self),
                        length,
                        destructor
                    )
                }
            )
        case .blob(let value):
            result = try bindBytes(
                Array(value),
                at: index,
                to: statement,
                allocations: &allocations,
                binder: sqlite3_bind_blob
            )
        }

        guard result == SQLITE_OK else {
            throw SQLiteDatabaseError.bindFailed(
                index: Int(index),
                code: result,
                message: Self.message(handle: handle)
            )
        }
    }

    private func bindBytes(
        _ bytes: [UInt8],
        at index: Int32,
        to statement: OpaquePointer,
        allocations: inout [UnsafeMutableRawPointer],
        binder: SQLiteBlobBinder
    ) throws -> Int32 {
        guard bytes.count <= Int32.max else {
            throw SQLiteDatabaseError.invalidParameter(index: Int(index), reason: "byte value exceeds Int32 length")
        }

        let allocation = UnsafeMutableRawPointer.allocate(
            byteCount: max(bytes.count, 1),
            alignment: 1
        )
        allocations.append(allocation)
        bytes.withUnsafeBytes { buffer in
            if let baseAddress = buffer.baseAddress, !bytes.isEmpty {
                allocation.copyMemory(from: baseAddress, byteCount: bytes.count)
            }
        }
        return binder(statement, index, allocation, Int32(bytes.count), nil)
    }

    private func columnValue(
        statement: OpaquePointer,
        columnIndex: Int32,
        columnName: String,
        handle: OpaquePointer
    ) throws -> SQLiteValue {
        switch sqlite3_column_type(statement, columnIndex) {
        case SQLITE_NULL:
            return .null
        case SQLITE_INTEGER:
            return .integer(sqlite3_column_int64(statement, columnIndex))
        case SQLITE_FLOAT:
            return .double(sqlite3_column_double(statement, columnIndex))
        case SQLITE_BLOB:
            guard let bytes = sqlite3_column_blob(statement, columnIndex) else {
                return .blob(Data())
            }
            let byteCount = Int(sqlite3_column_bytes(statement, columnIndex))
            guard byteCount > 0 else {
                return .blob(Data())
            }
            return .blob(Data(bytes: bytes, count: byteCount))
        default:
            // Force the UTF-8 representation before taking its byte count, as
            // SQLite's result-value API requires for stable conversion semantics.
            // SQL NULL is handled above and empty text still has a valid pointer,
            // so a nil pointer is a failed conversion rather than empty content.
            guard let bytes = sqlite3_column_text(statement, columnIndex) else {
                throw SQLiteDatabaseError.columnConversionFailed(
                    column: columnName,
                    code: sqlite3_errcode(handle),
                    message: Self.message(handle: handle)
                )
            }
            let byteCount = Int(sqlite3_column_bytes(statement, columnIndex))
            guard byteCount > 0 else {
                return .text("")
            }
            let data = Data(bytes: bytes, count: byteCount)
            guard let text = Self.strictUTF8String(from: data) else {
                throw SQLiteDatabaseError.invalidTextEncoding(column: columnName)
            }
            return .text(text)
        }
    }

    /// Decodes UTF-8 without repairing malformed input or treating a leading
    /// U+FEFF scalar as a byte-order mark. SQLite already supplies a byte length
    /// and forces the UTF-8 representation, so every scalar is payload content.
    private static func strictUTF8String(from data: Data) -> String? {
        var decoder = UTF8()
        var byteIterator = data.makeIterator()
        var scalars = String.UnicodeScalarView()
        while true {
            switch decoder.decode(&byteIterator) {
            case .scalarValue(let scalar):
                scalars.append(scalar)
            case .emptyInput:
                return String(scalars)
            case .error:
                return nil
            }
        }
    }

    private static func message(handle: OpaquePointer?) -> String {
        guard let handle,
            let message = sqlite3_errmsg(handle)
        else {
            return "SQLite error"
        }
        return String(cString: message)
    }
}
