import React, { useState, useEffect } from 'react';
import {
  X,
  Cloud,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Copy,
  Check,
  UserPlus,
  ExternalLink,
  Search,
} from 'lucide-react';
import { runCloudDiagnostic, CloudDiagnosticResult } from '../lib/cloudHealth';
import {
  runInviteDiagnostics,
  InviteDiagnosticReport,
} from '../lib/inviteDiagnostics';
import { useAuth } from '../contexts/AuthContext';
import { getAccountIdentity, getMaskedUserDiagnosticLabel } from '../lib/usernameAuth';
import { CollabProject } from '../types';

interface CloudDiagnosticModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeCollabProject?: CollabProject | null;
  ownedCollabProjects?: CollabProject[];
}

export const CloudDiagnosticModal: React.FC<CloudDiagnosticModalProps> = ({
  isOpen,
  onClose,
  activeCollabProject = null,
  ownedCollabProjects = [],
}) => {
  const { currentUser } = useAuth();
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<CloudDiagnosticResult | null>(null);
  const [isCopied, setIsCopied] = useState(false);

  // Stage 0: Kiểm tra mời thành viên
  const [testJoinCode, setTestJoinCode] = useState('');
  const [testSearchQuery, setTestSearchQuery] = useState('');
  const [isRunningInviteDiag, setIsRunningInviteDiag] = useState(false);
  const [inviteReport, setInviteReport] = useState<InviteDiagnosticReport | null>(null);
  const [isInviteReportCopied, setIsInviteReportCopied] = useState(false);

  const executeDiagnostic = async () => {
    setIsRunning(true);
    try {
      const res = await runCloudDiagnostic(currentUser);
      setResult(res);
    } catch (err) {
      console.error('[Diagnostic] Lỗi khi chạy kiểm tra đám mây:', err);
    } finally {
      setIsRunning(false);
    }
  };

  const executeInviteDiagnostic = async (overrideSearchQuery?: string) => {
    setIsRunningInviteDiag(true);
    setIsInviteReportCopied(false);
    try {
      const report = await runInviteDiagnostics({
        currentUser,
        activeCollabProject,
        ownedCollabProjects,
        testJoinCode,
        testSearchQuery:
          overrideSearchQuery !== undefined ? overrideSearchQuery : testSearchQuery,
      });
      setInviteReport(report);
    } catch (err) {
      console.error('[Invite:diag] Lỗi khi chạy kiểm tra mời thành viên:', err);
    } finally {
      setIsRunningInviteDiag(false);
    }
  };

  const handleTestFindMyself = () => {
    if (!currentUser) {
      executeInviteDiagnostic('');
      return;
    }
    const identity = getAccountIdentity(currentUser);
    const selfQuery = identity.username
      ? `@${identity.username}`
      : (identity.displayLabel || '').trim();
    setTestSearchQuery(selfQuery);
    executeInviteDiagnostic(selfQuery);
  };

  useEffect(() => {
    if (isOpen) {
      executeDiagnostic();
      setIsCopied(false);
      setIsInviteReportCopied(false);
    }
  }, [isOpen, currentUser]);

  const handleCopyReport = () => {
    if (!result?.reportText) return;
    const combinedReport = inviteReport
      ? `${result.reportText}\n\n${inviteReport.reportText}`
      : result.reportText;
    navigator.clipboard.writeText(combinedReport).then(() => {
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2500);
    });
  };

  const handleCopyInviteReport = () => {
    if (!inviteReport?.reportText) return;
    navigator.clipboard.writeText(inviteReport.reportText).then(() => {
      setIsInviteReportCopied(true);
      setTimeout(() => setIsInviteReportCopied(false), 2500);
    });
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 sm:pt-[max(0.75rem,var(--safe-top))] sm:pb-[max(0.75rem,var(--safe-bottom))] sm:pl-[max(0.75rem,var(--safe-left))] sm:pr-[max(0.75rem,var(--safe-right))] bg-overlay backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="relative w-full max-w-xl max-h-viewport-92 sm:max-h-viewport-90 flex flex-col bg-elevated border-t sm:border border-default rounded-t-[var(--radius-xl)] sm:rounded-[var(--radius-lg)] shadow-[var(--shadow-overlay)] text-primary overflow-hidden animate-in slide-in-from-bottom sm:zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 flex-shrink-0">
          <div className="w-10 h-1 rounded-full bg-[var(--border-strong)]" />
        </div>
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 sm:px-6 py-3 sm:py-4 border-b border-subtle flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-[var(--radius-sm)] bg-accent-soft text-accent flex-shrink-0">
              <Cloud className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-primary flex flex-wrap items-center gap-2">
                <span>Kiểm tra kết nối đám mây</span>
                {result && (
                  <span
                    className={`text-[11px] font-medium px-2 py-0.5 rounded-[var(--radius-sm)] ${
                      result.overallStatus === 'healthy'
                        ? 'bg-success-soft text-success border border-success/30'
                        : result.overallStatus === 'warning'
                        ? 'bg-warning-soft text-warning border border-warning/30'
                        : 'bg-danger-soft text-danger border border-danger/30'
                    }`}
                  >
                    {result.overallStatus === 'healthy'
                      ? '✓ Hoạt động tốt'
                      : result.overallStatus === 'warning'
                      ? '⚠ Cần lưu ý'
                      : '✗ Cần thiết lập'}
                  </span>
                )}
              </h3>
              <p className="text-xs text-secondary mt-0.5">
                Chẩn đoán Firebase Auth, Firestore, Realtime Database và mời thành viên
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="touch-target inline-flex items-center justify-center p-1.5 text-muted hover:text-primary hover:bg-[var(--border-subtle)] rounded-[var(--radius-sm)] transition-colors cursor-pointer flex-shrink-0"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 space-y-4">
          {/* Metadata container */}
          {result && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 p-3 rounded-[var(--radius-md)] bg-panel border border-default text-xs">
              <div>
                <span className="text-[10px] text-muted block uppercase font-mono">Project ID</span>
                <span className="font-semibold text-primary truncate block font-mono">
                  {result.projectId}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-muted block uppercase font-mono">Tên miền</span>
                <span className="font-semibold text-primary truncate block font-mono">
                  {result.domain}
                </span>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <span className="text-[10px] text-muted block uppercase font-mono">Tài khoản</span>
                <span className="font-semibold text-primary truncate block font-mono">
                  {currentUser ? getMaskedUserDiagnosticLabel(currentUser) : 'Khách (Guest)'}
                </span>
              </div>
            </div>
          )}

          {/* List of cloud check results */}
          <div className="space-y-2.5">
            {isRunning && !result ? (
              <div className="py-12 flex flex-col items-center justify-center text-secondary gap-3">
                <RefreshCw className="w-6 h-6 animate-spin text-accent" />
                <span className="text-xs font-medium">Đang kiểm tra các dịch vụ đám mây...</span>
              </div>
            ) : (
              result?.checks.map((chk) => (
                <div
                  key={chk.id}
                  className={`p-3 rounded-[var(--radius-md)] border transition-all ${
                    chk.status === 'success'
                      ? 'bg-success-soft/20 border-success/30'
                      : chk.status === 'warning'
                      ? 'bg-warning-soft/20 border-warning/30'
                      : 'bg-danger-soft/20 border-danger/30'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {chk.status === 'success' && (
                      <CheckCircle2 className="w-4 h-4 text-success flex-shrink-0 mt-0.5" />
                    )}
                    {chk.status === 'warning' && (
                      <AlertTriangle className="w-4 h-4 text-warning flex-shrink-0 mt-0.5" />
                    )}
                    {chk.status === 'error' && (
                      <XCircle className="w-4 h-4 text-danger flex-shrink-0 mt-0.5" />
                    )}

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-primary">
                          {chk.name}
                        </span>
                        <span
                          className={`text-[10px] font-mono font-medium px-1.5 py-0.5 rounded-[var(--radius-xs)] ${
                            chk.status === 'success'
                              ? 'text-success bg-success-soft'
                              : chk.status === 'warning'
                              ? 'text-warning bg-warning-soft'
                              : 'text-danger bg-danger-soft'
                          }`}
                        >
                          {chk.status === 'success' ? '✓ Đạt' : chk.status === 'warning' ? '⚠ Lưu ý' : '✗ Lỗi'}
                        </span>
                      </div>

                      <p className="text-xs text-secondary mt-1 leading-relaxed">
                        {chk.details}
                      </p>

                      {chk.recommendation && (
                        <div className="mt-2 pt-2 border-t border-[var(--border-subtle)] text-[11px] text-primary/90 flex items-start gap-1.5 bg-elevated/40 p-2 rounded-[var(--radius-xs)]">
                          <span className="font-semibold text-accent flex-shrink-0">Hướng dẫn khắc phục:</span>
                          <span className="leading-relaxed">{chk.recommendation}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Stage 0: Kiểm tra mời thành viên (7 bước a -> g) */}
          <div className="p-3.5 rounded-[var(--radius-md)] bg-panel border border-default space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="p-1.5 rounded-[var(--radius-xs)] bg-accent-soft text-accent flex-shrink-0">
                  <UserPlus className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-bold text-primary">Kiểm tra mời thành viên</h4>
                  <p className="text-[11px] text-muted">
                    Chẩn đoán mã 4 số, listener chủ dự án, tìm kiếm người dùng &amp; Firestore Rules (ghi log [Invite:a..g])
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {inviteReport && (
                  <button
                    type="button"
                    onClick={handleCopyInviteReport}
                    className="touch-target-h px-2.5 py-1 rounded-[var(--radius-sm)] text-[11px] font-medium text-primary bg-elevated hover:bg-[var(--border-subtle)] border border-default transition-colors flex items-center gap-1 cursor-pointer"
                  >
                    {isInviteReportCopied ? (
                      <>
                        <Check className="w-3 h-3 text-success" />
                        <span className="text-success">Đã sao chép</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 text-muted" />
                        <span>Sao chép báo cáo</span>
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => executeInviteDiagnostic()}
                  disabled={isRunningInviteDiag}
                  className="touch-target-h px-3 py-1 rounded-[var(--radius-sm)] text-xs font-semibold text-accent-on bg-accent hover:bg-[var(--accent-hover)] transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRunningInviteDiag ? 'animate-spin' : ''}`} />
                  <span>{isRunningInviteDiag ? 'Đang kiểm tra...' : 'Kiểm tra mời thành viên'}</span>
                </button>
              </div>
            </div>

            {/* Optional diagnostic test inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="diag-join-code-input"
                  className="block text-[11px] font-medium text-secondary mb-1"
                >
                  Mã 4 số thử đọc (bước d)
                </label>
                <input
                  id="diag-join-code-input"
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={testJoinCode}
                  onChange={(e) => setTestJoinCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="Để trống = mã dự án / 0000"
                  className="w-full h-8 px-2.5 text-xs font-mono bg-input border border-default rounded-[var(--radius-sm)] text-primary placeholder-muted outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-base)]"
                />
              </div>

              <div>
                <label
                  htmlFor="diag-search-query-input"
                  className="block text-[11px] font-medium text-secondary mb-1"
                >
                  Từ khóa tìm kiếm thử (bước f)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="diag-search-query-input"
                    type="text"
                    value={testSearchQuery}
                    onChange={(e) => setTestSearchQuery(e.target.value)}
                    placeholder="Tên, @username hoặc email..."
                    className="flex-1 min-w-0 h-8 px-2.5 text-xs bg-input border border-default rounded-[var(--radius-sm)] text-primary placeholder-muted outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-base)]"
                  />
                  <button
                    type="button"
                    onClick={handleTestFindMyself}
                    disabled={isRunningInviteDiag}
                    className="h-8 px-2.5 rounded-[var(--radius-sm)] text-[11px] font-medium text-secondary hover:text-primary bg-elevated hover:bg-[var(--border-subtle)] border border-default transition-colors flex items-center gap-1 flex-shrink-0 cursor-pointer disabled:opacity-50"
                    title="Chạy kiểm tra tìm kiếm bằng chính tài khoản hiện tại"
                  >
                    <Search className="w-3 h-3 text-accent" />
                    <span>Tìm chính tôi</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Invite diagnostic steps output */}
            {inviteReport && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between text-[11px] text-muted border-b border-subtle pb-1.5">
                  <span>
                    Kết quả kiểm tra lúc {inviteReport.timestamp} ({inviteReport.steps.filter((s) => s.passed).length}/{inviteReport.steps.length} bước đạt)
                  </span>
                  <span className={inviteReport.overallPassed ? 'text-success font-semibold' : 'text-danger font-semibold'}>
                    {inviteReport.overallPassed ? '✓ Đạt toàn bộ' : '✗ Phát hiện lỗi'}
                  </span>
                </div>

                {inviteReport.steps.map((st) => (
                  <div
                    key={st.id}
                    className={`p-2.5 rounded-[var(--radius-sm)] border ${
                      st.passed
                        ? 'bg-success-soft/15 border-success/30'
                        : 'bg-danger-soft/15 border-danger/30'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {st.passed ? (
                        <CheckCircle2 className="w-4 h-4 text-success flex-shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-danger flex-shrink-0 mt-0.5" />
                      )}
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-primary">{st.title}</span>
                          <span
                            className={`text-[10px] font-mono font-semibold flex-shrink-0 ${
                              st.passed ? 'text-success' : 'text-danger'
                            }`}
                          >
                            {st.passed ? '✓' : '✗'}
                          </span>
                        </div>

                        <p className="text-xs text-secondary leading-relaxed">{st.summary}</p>

                        {(st.errorCode || st.errorMessage) && (
                          <div className="text-[11px] font-mono text-muted break-words bg-elevated/60 px-2 py-1 rounded-[var(--radius-xs)] border border-subtle">
                            {st.errorCode && <span className="text-danger font-semibold">[{st.errorCode}] </span>}
                            {st.errorMessage}
                          </div>
                        )}

                        {st.indexLink && (
                          <a
                            href={st.indexLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline font-medium break-all"
                          >
                            <ExternalLink className="w-3 h-3 flex-shrink-0" />
                            <span>Mở liên kết tạo Firestore Index</span>
                          </a>
                        )}

                        {st.subItems && st.subItems.length > 0 ? (
                          <div className="mt-1.5 space-y-1.5 pl-1 border-l-2 border-subtle">
                            {st.subItems.map((sub, idx) => (
                              <div key={`${st.id}_sub_${idx}`} className="pl-2 text-[11px] space-y-0.5">
                                <div className="flex items-start gap-1.5">
                                  <span className={sub.passed ? 'text-success font-bold' : 'text-danger font-bold'}>
                                    {sub.passed ? '✓' : '✗'}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <span className="font-medium text-primary">{sub.label}: </span>
                                    <span className="text-secondary">{sub.detail}</span>
                                  </div>
                                </div>
                                {(sub.errorCode || sub.errorMessage) && (
                                  <div className="text-[10px] font-mono text-muted break-words pl-4">
                                    {sub.errorCode ? `[${sub.errorCode}] ` : ''}
                                    {sub.errorMessage}
                                  </div>
                                )}
                                {sub.indexLink && (
                                  <a
                                    href={sub.indexLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[10px] text-accent hover:underline pl-4"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    <span>Tạo Index cho truy vấn này</span>
                                  </a>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : (
                          st.details.length > 0 && (
                            <ul className="text-[11px] font-mono text-muted space-y-0.5 pt-0.5">
                              {st.details.map((line, i) => (
                                <li key={`${st.id}_d_${i}`} className="break-words">
                                  • {line}
                                </li>
                              ))}
                            </ul>
                          )
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between touch-gap gap-2 px-4 sm:px-6 pt-3 pb-[max(0.875rem,var(--safe-bottom))] sm:py-3.5 border-t border-subtle bg-panel/50 flex-shrink-0">
          <button
            type="button"
            onClick={executeDiagnostic}
            disabled={isRunning}
            className="touch-target-h px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-medium text-secondary hover:text-primary bg-elevated hover:bg-[var(--border-subtle)] border border-default transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRunning ? 'animate-spin' : ''}`} />
            <span>Kiểm tra lại</span>
          </button>

          <div className="flex items-center touch-gap gap-2 ml-auto">
            <button
              type="button"
              onClick={handleCopyReport}
              disabled={!result || isRunning}
              className="touch-target-h px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-medium text-primary bg-elevated hover:bg-[var(--border-subtle)] border border-default transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isCopied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-success" />
                  <span className="text-success">Đã sao chép!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-muted" />
                  <span>Sao chép báo cáo</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="touch-target-h px-4 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold text-accent-on bg-accent hover:bg-[var(--accent-hover)] transition-all cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
