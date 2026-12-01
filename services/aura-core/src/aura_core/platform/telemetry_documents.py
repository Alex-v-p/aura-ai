"""Closed span-operation vocabulary of the document retrieval component.

Kept beside ``telemetry.py`` (which is at its size ceiling).  The collection
operations cover the owner's document collections: ``read`` lists collections
or a collection's documents, ``write`` creates, renames, deletes or changes
memberships.  Spans carry metadata only (outcome, dependency, error class).
"""

DOCUMENT_RETRIEVAL_SPAN_OPERATIONS = frozenset(
    {
        "document.search",
        "document.preview",
        "document.detail",
        "document.passage",
        "document.collection.read",
        "document.collection.write",
    }
)

__all__ = ["DOCUMENT_RETRIEVAL_SPAN_OPERATIONS"]
