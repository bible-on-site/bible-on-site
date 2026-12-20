//! Phase 0 pipeline: Ingest → Retrieve → Surface.
//!
//! Later phases can add semantic retrieval and answer extraction once the
//! thin keyword slice is correct, observable, and testable end to end.

pub mod ingest;
pub mod normalize;
pub mod retrieve;
pub mod surface;
