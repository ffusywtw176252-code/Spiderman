import React, { useState } from 'react';
import { Flag, Loader2, X } from 'lucide-react';
import { submitReport } from '../lib/platformDb.ts';

interface ReportModalProps {
  reporterUid: string;
  targetType: 'user' | 'post';
  targetId: string;
  targetLabel?: string;
  onClose: () => void;
}

const REPORT_REASONS = [
  'Spam or scam',
  'Harassment or hate speech',
  'Impersonation',
  'Unauthorized copyrighted content',
  'Inappropriate content',
  'Other',
];

export const ReportModal: React.FC<ReportModalProps> = ({
  reporterUid,
  targetType,
  targetId,
  targetLabel,
  onClose,
}) => {
  const [reason, setReason] = useState(REPORT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await submitReport({
        reporterUid,
        targetType,
        targetId,
        targetLabel,
        reason,
        details,
      });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Report ${targetType}`}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-neutral-800 bg-black p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Flag className="w-4 h-4 text-neutral-400" />
            <span>Report {targetType === 'user' ? 'User' : 'Post'}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report dialog"
            className="p-1.5 text-neutral-400 hover:text-white rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {submitted ? (
          <div className="space-y-4 py-3 text-center">
            <p className="text-sm font-medium text-white">Report submitted</p>
            <p className="text-xs text-neutral-400 leading-relaxed">
              Thank you. The Super Admin will review this report shortly.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-5 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
            {targetLabel && (
              <div className="text-xs text-neutral-400">
                Reporting: <span className="text-white font-medium">{targetLabel}</span>
              </div>
            )}

            <label className="block space-y-1.5 text-xs text-neutral-400">
              <span>Reason</span>
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-lg bg-neutral-950 border border-neutral-800 text-sm text-white focus:outline-none focus:border-neutral-600"
              >
                {REPORT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5 text-xs text-neutral-400">
              <span>Additional details (optional)</span>
              <textarea
                value={details}
                onChange={(e) => setDetails(e.target.value.slice(0, 800))}
                rows={3}
                placeholder="Share helpful context for the reviewer…"
                className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 resize-y"
              />
            </label>

            {error && (
              <p role="alert" className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-4 rounded-lg border border-neutral-800 text-xs font-medium text-neutral-300 hover:bg-neutral-900"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[40px] inline-flex items-center gap-2 px-5 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-50"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Submit Report</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
