interface Citation {
  id?: string;
  chunkId: string;
  documentId: string;
  documentName?: string;
  pageNumber?: number | null;
  quotedText?: string | null;
}

interface SourceReferenceProps {
  citation: Citation;
  organizationId?: string;
  onClose: () => void;
}

export default function SourceReference({ citation, organizationId, onClose }: SourceReferenceProps) {
  return (
    <div className="rounded-lg border border-zinc-200 p-4 text-sm dark:border-zinc-800">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium">{citation.documentName ?? "Document"}</p>
          <p className="text-xs text-zinc-500">
            {citation.pageNumber ? `Page ${citation.pageNumber}` : "Page unavailable"}
          </p>
        </div>
        <button type="button" className="text-xs text-zinc-500 hover:underline" onClick={onClose}>
          Close
        </button>
      </div>
      {citation.quotedText && (
        <blockquote className="mt-3 border-l-2 border-purple-500 pl-3 text-zinc-700 dark:text-zinc-300">
          {citation.quotedText}
        </blockquote>
      )}
      <a
        className="mt-3 inline-block text-xs text-purple-700 hover:underline dark:text-purple-300"
        href={`/api/documents/${citation.documentId}/download?organizationId=${encodeURIComponent(organizationId ?? "")}`}
        target="_blank"
        rel="noreferrer"
      >
        Open document
      </a>
    </div>
  );
}