import React, { useState, useMemo, useEffect, useRef, useDeferredValue, useId } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { useQuery, useMutation, useQueryClient, queryOptions } from '@tanstack/react-query';
import { useForm } from '@tanstack/react-form';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Wrench, Plus, X, Search, Save, Loader2, AlertCircle, AlertTriangle,
  HardHat, Calendar, Clock, MapPin, CheckCircle2,
  MessageSquare, Pencil, Send, ShieldAlert, Trash2, UserCircle,
  WifiOff, RefreshCw
} from 'lucide-react';
import { format, parseISO, isValid, isBefore, startOfDay } from 'date-fns';
import { toast } from 'sonner';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import {
  maintenanceService,
  type MaintenanceTicket,
  type MaintenanceStatus,
  type StaffMemberSummary,
} from '../services/maintenanceService';

// ------------------------------------------------------------------
// 1. STRICT OFFLINE QUERY OPTIONS (Scoped Keys)
// ------------------------------------------------------------------
const ticketsOptions = queryOptions({
  queryKey: ['maintenance_tickets'],
  queryFn: () => maintenanceService.getTickets(),
  staleTime: 1000 * 60 * 5,
  gcTime: 1000 * 60 * 60 * 24 * 15,
  networkMode: 'offlineFirst',
  meta: { persist: true },
});

const staffOptions = queryOptions({
  queryKey: ['maintenance_staff_members'],
  queryFn: () => maintenanceService.getStaffMembers(),
  staleTime: 1000 * 60 * 60,
  gcTime: 1000 * 60 * 60 * 24 * 15,
  networkMode: 'offlineFirst',
  meta: { persist: true },
});

// ------------------------------------------------------------------
// 2. ROUTE CONFIGURATION (Crash-Safe Loader)
// ------------------------------------------------------------------
export const Route = createFileRoute('/safety/maintenance')({
  loader: async ({ context: { queryClient } }) => {
    if (!queryClient) return;
    try {
      // @ts-ignore
      await Promise.all([
        queryClient.ensureQueryData(ticketsOptions),
        queryClient.ensureQueryData(staffOptions),
      ]);
    } catch (err) {
      console.warn('[Maintenance Route] Pre-fetch failed; falling back to client state:', err);
    }
  },
  component: MaintenanceTicketsPage,
});

// ------------------------------------------------------------------
// 3. SAFE HELPERS & HOOKS
// ------------------------------------------------------------------
function useIsMobile() {
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );
  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 1024);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);
  return isMobile;
}

function useIsOnline() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);
  return isOnline;
}

function parseSafeDate(isoString?: string | null): Date | null {
  if (!isoString) return null;
  const parsed = parseISO(isoString);
  if (isValid(parsed)) return parsed;
  const fallback = new Date(isoString);
  return isValid(fallback) ? fallback : null;
}

function formatSafeDate(isoString?: string | null, pattern = 'dd MMM yyyy', fallback = '—'): string {
  const d = parseSafeDate(isoString);
  if (!d) return fallback;
  try {
    return format(d, pattern);
  } catch {
    return fallback;
  }
}

function isTicketOverdue(ticket: MaintenanceTicket): boolean {
  if (ticket.status === 'RESOLVED' || !ticket.due_date) return false;
  const due = parseSafeDate(ticket.due_date);
  if (!due) return false;
  return isBefore(startOfDay(due), startOfDay(new Date()));
}

const getPriorityBadge = (priority: string) => {
  switch (priority) {
    case 'CRITICAL':
      return 'text-white bg-rose-600 border-rose-700 shadow-rose-600/20';
    case 'HIGH':
      return 'text-orange-800 bg-orange-100 border-orange-300';
    case 'MEDIUM':
      return 'text-amber-800 bg-amber-50 border-amber-200';
    default:
      return 'text-emerald-700 bg-emerald-50 border-emerald-200';
  }
};

const getStatusBadge = (status: string) => {
  switch (status) {
    case 'RESOLVED':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'IN_PROGRESS':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'WAITING_ON_PARTS':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
};

const formatDateInputValue = (isoString?: string | null) =>
  formatSafeDate(isoString, 'yyyy-MM-dd', '');

// ------------------------------------------------------------------
// 4. MAIN COMPONENT
// ------------------------------------------------------------------
export function MaintenanceTicketsPage() {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('safety:write');
  const canDelete = hasPermission('admin:write') || hasPermission('safety:manage');
  const isMobile = useIsMobile();
  const isOnline = useIsOnline();
  const scrollParentRef = useRef<HTMLDivElement>(null);
  const channelUid = useId().replace(/:/g, '');

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [pendingStatusChange, setPendingStatusChange] = useState<MaintenanceStatus | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [statusFilter, setStatusFilter] = useState<'ALL' | MaintenanceStatus>('ALL');

  // Unique per-mount Supabase Realtime channel + active-only invalidation
  useEffect(() => {
    const channel = supabase
      .channel(`maintenance-db-changes-${channelUid}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'maintenance_tickets' },
        () => {
          queryClient.invalidateQueries({
            queryKey: ['maintenance_tickets'],
            refetchType: 'active',
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [queryClient, channelUid]);

  const {
    data: tickets = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery(ticketsOptions);

  const { data: staffMembers = [] } = useQuery(staffOptions);

  const staffMap = useMemo(
    () => new Map(staffMembers.map((s: StaffMemberSummary) => [s.id, s])),
    [staffMembers]
  );

  const formatStaffLabel = (id?: string | null, fallback = 'Unassigned') => {
    if (!id) return fallback;
    const s = staffMap.get(id);
    if (!s) return 'Unknown Staff';
    return `${s.name || s.email || 'Staff'}${s.initials ? ` (${s.initials})` : ''}`;
  };

  const selectedTicket = useMemo(
    () => tickets.find((t: MaintenanceTicket) => t.id === selectedTicketId) || null,
    [tickets, selectedTicketId]
  );

  const statusCounts = useMemo(() => {
    const counts = {
      ALL: tickets.length,
      OPEN: 0,
      IN_PROGRESS: 0,
      WAITING_ON_PARTS: 0,
      RESOLVED: 0,
    };
    for (const t of tickets) {
      if (t.status in counts) {
        counts[t.status as MaintenanceStatus] += 1;
      }
    }
    return counts;
  }, [tickets]);

  const filteredTickets = useMemo(() => {
    let result = tickets;

    if (statusFilter !== 'ALL') {
      result = result.filter((t: MaintenanceTicket) => t.status === statusFilter);
    }

    if (deferredSearch.trim()) {
      const lower = deferredSearch.toLowerCase();
      result = result.filter((ticket: MaintenanceTicket) =>
        (ticket.title || '').toLowerCase().includes(lower) ||
        (ticket.location || '').toLowerCase().includes(lower) ||
        (ticket.category || '').toLowerCase().includes(lower) ||
        (ticket.description || '').toLowerCase().includes(lower) ||
        (ticket.temporary_action || '').toLowerCase().includes(lower) ||
        (ticket.resolution_notes || '').toLowerCase().includes(lower)
      );
    }

    return result;
  }, [tickets, deferredSearch, statusFilter]);

  const rowVirtualizer = useVirtualizer({
    count: filteredTickets.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => (isMobile ? 248 : 96),
    overscan: 6,
  });

  // Re-measure rows cleanly when rotating tablets or switching mobile/desktop breakpoints
  useEffect(() => {
    rowVirtualizer.measure();
  }, [isMobile, rowVirtualizer]);

  const virtualItems = rowVirtualizer.getVirtualItems();
  const tableGridCols =
    'minmax(260px, 1.8fr) minmax(185px, 1.15fr) minmax(120px, 0.75fr) minmax(160px, 1.05fr) minmax(165px, 1fr)';

  const tabs = [
    { id: 'ALL', label: 'All Tickets', count: statusCounts.ALL },
    { id: 'OPEN', label: 'Open', count: statusCounts.OPEN },
    { id: 'IN_PROGRESS', label: 'In Progress', count: statusCounts.IN_PROGRESS },
    { id: 'WAITING_ON_PARTS', label: 'Waiting Parts', count: statusCounts.WAITING_ON_PARTS },
    { id: 'RESOLVED', label: 'Resolved', count: statusCounts.RESOLVED },
  ] as const;

  const openTicketModal = (ticketId: string, nextStatus: MaintenanceStatus | null = null) => {
    setSelectedTicketId(ticketId);
    setPendingStatusChange(nextStatus);
  };

  const closeTicketModal = () => {
    setSelectedTicketId(null);
    setPendingStatusChange(null);
  };

  return (
    <div className="h-[calc(100vh-6rem)] flex flex-col space-y-4 lg:space-y-5 animate-in fade-in duration-500 w-full">

      {/* --- OFFLINE READ-ONLY BANNER --- */}
      {!isOnline && (
        <div className="flex items-center justify-between gap-3 bg-amber-50 border border-amber-300 text-amber-900 px-4 py-2.5 rounded-xl text-xs font-bold shrink-0">
          <div className="flex items-center gap-2">
            <WifiOff size={15} className="text-amber-600 shrink-0" />
            <span>Offline Mode — Viewing cached maintenance tickets (read-only until Wi-Fi reconnects).</span>
          </div>
        </div>
      )}

      {/* --- BLOCK A: HEADER RIBBON --- */}
      <div className="flex justify-between items-start w-full portrait:flex landscape:hidden lg:landscape:flex shrink-0">
        <div className="shrink-0 pr-4 flex flex-col gap-1.5">
          <h1 className="text-xl lg:text-2xl font-black text-slate-900 tracking-tight leading-none">
            Maintenance Log
          </h1>
          <p className="text-[10px] lg:text-xs text-slate-500 font-bold uppercase tracking-widest">
            Enclosure Repairs &amp; Infrastructure
          </p>
        </div>

        {canWrite && (
          <button
            onClick={() => setIsCreateModalOpen(true)}
            disabled={!isOnline}
            title={!isOnline ? 'Reconnect to Wi-Fi to submit new tickets' : undefined}
            className="flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-white px-3 lg:px-4 py-2 lg:py-2.5 rounded-xl text-[10px] lg:text-xs font-black uppercase tracking-widest transition-all shadow-sm active:scale-95 shrink-0"
          >
            <Plus size={14} className="text-blue-400" />
            <span>Submit Ticket</span>
          </button>
        )}
      </div>

      {/* --- BLOCK B: CONTROL DECK --- */}
      <div className="flex flex-col sm:flex-row flex-wrap gap-2 lg:gap-3 w-full bg-slate-50/80 p-2 lg:p-3 rounded-2xl border border-slate-200 shadow-inner portrait:flex landscape:hidden lg:landscape:flex shrink-0">
        <div className="relative flex-1 min-w-[200px] lg:w-96 shrink-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            type="text"
            placeholder="Search by title, location, category, notes..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-xs lg:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm placeholder:text-slate-400 font-medium"
          />
        </div>
      </div>

      {/* --- BLOCK C: CATEGORY TABS WITH COUNTS --- */}
      <div className="grid grid-cols-2 sm:grid-cols-5 lg:flex lg:gap-2 w-full shrink-0 gap-1.5 overflow-x-auto pb-1 lg:pb-0">
        {tabs.map((tab) => {
          const isActive = statusFilter === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id as any)}
              className={`px-2.5 lg:px-4 py-1.5 lg:py-2 rounded-xl text-[9px] lg:text-xs font-black uppercase tracking-widest whitespace-nowrap transition-all shadow-sm flex items-center justify-center gap-1.5 ${
                isActive
                  ? 'bg-slate-900 text-white border border-slate-800 shadow-slate-900/20'
                  : 'bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-700 border border-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[9px] font-black ${
                  isActive ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* --- BLOCK D: CHAMELEON DATA GRID --- */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm flex flex-col flex-1 min-h-0 overflow-hidden relative">
        {isLoading && (
          <div className="absolute inset-0 bg-white/50 backdrop-blur-sm z-10 flex items-center justify-center rounded-2xl">
            <div className="bg-white p-4 rounded-2xl shadow-xl flex items-center gap-3 border border-slate-100">
              <Loader2 className="animate-spin text-blue-600" size={24} />
              <span className="text-sm font-bold text-slate-700">Syncing Maintenance Tickets...</span>
            </div>
          </div>
        )}

        <div ref={scrollParentRef} className="flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar bg-slate-50/30">
          {/* Desktop Table Header */}
          <div
            className="hidden lg:grid border-b border-slate-200 bg-slate-50 text-[10px] font-black text-slate-500 uppercase tracking-widest sticky top-0 z-20 backdrop-blur-md"
            style={{ gridTemplateColumns: tableGridCols }}
          >
            <div className="px-5 py-4 flex items-center justify-start text-left">Issue Title &amp; Location</div>
            <div className="px-5 py-4 flex items-center justify-start text-left">Date Logged &amp; Target Due</div>
            <div className="px-5 py-4 flex items-center justify-start text-left">Priority</div>
            <div className="px-5 py-4 flex items-center justify-start text-left">Assigned Technician</div>
            <div className="px-5 py-4 flex items-center justify-end text-right">Status</div>
          </div>

          <div className="p-3 lg:p-0">
            {isError && tickets.length === 0 ? (
              <div className="p-8 lg:p-12 text-center flex flex-col items-center">
                <div className="w-12 h-12 bg-rose-50 rounded-2xl flex items-center justify-center mb-3 border border-rose-200">
                  <AlertTriangle size={22} className="text-rose-600" />
                </div>
                <p className="font-black text-slate-900 mb-1 text-sm">Could not load maintenance tickets</p>
                <p className="text-xs text-slate-500 font-medium mb-4 max-w-md">
                  {(error as Error)?.message || 'Database connection error.'}
                </p>
                <button
                  type="button"
                  onClick={() => refetch()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black uppercase tracking-widest"
                >
                  <RefreshCw size={13} />
                  Retry
                </button>
              </div>
            ) : filteredTickets.length === 0 && !isLoading ? (
              <div className="p-8 lg:p-12 text-center text-slate-500 flex flex-col items-center">
                <div className="w-12 h-12 lg:w-16 lg:h-16 bg-white rounded-xl lg:rounded-2xl flex items-center justify-center mb-4 border border-slate-200 shadow-sm">
                  <Wrench size={24} className="text-slate-400" />
                </div>
                <p className="font-black text-slate-700 mb-1 text-sm tracking-tight">No tickets found</p>
                <p className="text-[10px] lg:text-xs font-medium">Try adjusting your search terms or filter tabs.</p>
              </div>
            ) : (
              <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
                {virtualItems.map((virtualRow) => {
                  const ticket = filteredTickets[virtualRow.index];
                  const updateCount = Array.isArray(ticket.updates) ? ticket.updates.length : 0;
                  const overdue = isTicketOverdue(ticket);
                  const isCriticalOpen = ticket.priority === 'CRITICAL' && ticket.status !== 'RESOLVED';

                  return (
                    <div
                      key={ticket.id}
                      data-index={virtualRow.index}
                      ref={rowVirtualizer.measureElement}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                      className={isMobile ? 'pb-3' : ''}
                    >
                      <div
                        onClick={() => openTicketModal(ticket.id, null)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openTicketModal(ticket.id, null);
                          }
                        }}
                        className={`w-full grid grid-cols-1 lg:grid border border-slate-200 lg:border-none lg:border-b border-b-slate-100 rounded-xl lg:rounded-none bg-white p-3.5 lg:p-0 hover:bg-blue-50/40 cursor-pointer transition-colors shadow-sm lg:shadow-none gap-3 lg:gap-0 box-border ${
                          isCriticalOpen ? 'border-l-4 border-l-rose-600 lg:border-l-4 lg:border-l-rose-600 bg-rose-50/20' : ''
                        }`}
                        style={{
                          gridTemplateColumns: isMobile ? '1fr' : tableGridCols,
                        }}
                      >
                        {/* 1. Issue Title & Location */}
                        <div className="w-full lg:px-5 lg:py-3.5 flex lg:items-center justify-start min-w-0 flex-col lg:flex-row gap-1.5 lg:gap-0">
                          {isMobile && <div className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1">Issue</div>}
                          <div className="space-y-1.5 w-full min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded text-[8px] lg:text-[9px] font-black uppercase tracking-widest border bg-slate-100 text-slate-700 border-slate-200">
                                {ticket.category || 'GENERAL'}
                              </span>
                              {ticket.location && (
                                <span className="inline-flex items-center gap-1 text-[9px] lg:text-[10px] font-bold text-slate-500">
                                  <MapPin size={11} className="text-slate-400 shrink-0" />
                                  {ticket.location}
                                </span>
                              )}
                              {updateCount > 0 && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[9px] font-black">
                                  <MessageSquare size={9} />
                                  {updateCount}
                                </span>
                              )}
                            </div>
                            <h3 className="text-xs lg:text-sm font-bold text-slate-900 line-clamp-1 leading-snug" title={ticket.title}>
                              {ticket.title}
                            </h3>
                            {ticket.description && (
                              <p className="text-[11px] font-medium text-slate-600 line-clamp-1 leading-relaxed" title={ticket.description}>
                                {ticket.description}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* 2. Date Logged & Target Due */}
                        <div className="w-full lg:px-5 lg:py-3.5 flex lg:items-center justify-start min-w-0 flex-col lg:flex-row gap-1 lg:gap-0">
                          {isMobile && <div className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1">Timing</div>}
                          <div className="flex flex-col gap-1 w-full">
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
                              <Clock size={12} className="text-slate-400 shrink-0" />
                              {formatSafeDate(ticket.created_at, 'dd MMM yyyy')}{' '}
                              <span className="text-slate-400 font-medium">
                                {formatSafeDate(ticket.created_at, 'HH:mm', '')}
                              </span>
                            </span>
                            {ticket.due_date ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={`inline-flex items-center gap-1 text-[10px] font-bold ${overdue ? 'text-rose-700' : 'text-slate-600'}`}>
                                  <Calendar size={11} className={overdue ? 'text-rose-500 shrink-0' : 'text-slate-400 shrink-0'} />
                                  Target:{' '}
                                  <span className={overdue ? 'text-rose-700 font-black' : 'text-slate-900 font-black'}>
                                    {formatSafeDate(ticket.due_date, 'dd MMM yyyy')}
                                  </span>
                                </span>
                                {overdue && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[8px] font-black uppercase tracking-widest">
                                    Overdue
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-[10px] font-medium text-slate-400">No Target Date</span>
                            )}
                          </div>
                        </div>

                        {/* 3. Priority */}
                        <div className="w-full lg:px-5 lg:py-3.5 flex lg:items-center justify-start min-w-0 flex-col lg:flex-row gap-1 lg:gap-0">
                          {isMobile && <div className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1">Priority</div>}
                          <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-widest border shadow-sm w-fit ${getPriorityBadge(ticket.priority)}`}>
                            {ticket.priority === 'CRITICAL' ? <AlertTriangle size={10} /> : <AlertCircle size={10} />}
                            {ticket.priority || 'MEDIUM'}
                          </span>
                        </div>

                        {/* 4. Assigned Technician */}
                        <div className="w-full lg:px-5 lg:py-3.5 flex lg:items-center justify-start min-w-0 flex-col lg:flex-row gap-1 lg:gap-0">
                          {isMobile && <div className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1">Assigned Technician</div>}
                          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                            <HardHat size={13} className="text-blue-600 shrink-0" />
                            <span className="truncate" title={formatStaffLabel(ticket.assigned_to)}>
                              {formatStaffLabel(ticket.assigned_to)}
                            </span>
                          </div>
                        </div>

                        {/* 5. Status (Selecting a new status opens modal for mandatory note) */}
                        <div
                          className={`w-full lg:px-5 lg:py-3.5 flex min-w-0 ${isMobile ? 'justify-between items-center pt-2 border-t border-slate-100 mt-1' : 'items-center justify-end'}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isMobile && (
                            <span className="text-[10px] font-bold text-blue-600 uppercase tracking-wider">
                              Tap row for details
                            </span>
                          )}
                          {canWrite && isOnline ? (
                            <select
                              aria-label="Change ticket status"
                              value={ticket.status || 'OPEN'}
                              onChange={(e) => {
                                const chosen = e.target.value as MaintenanceStatus;
                                if (chosen !== ticket.status) {
                                  openTicketModal(ticket.id, chosen);
                                }
                              }}
                              className={`px-2.5 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-widest border cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/30 transition-all ${getStatusBadge(ticket.status)}`}
                            >
                              <option value="OPEN">OPEN</option>
                              <option value="IN_PROGRESS">IN PROGRESS</option>
                              <option value="WAITING_ON_PARTS">WAITING ON PARTS</option>
                              <option value="RESOLVED">RESOLVED</option>
                            </select>
                          ) : (
                            <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-widest border ${getStatusBadge(ticket.status)}`}>
                              {ticket.status === 'RESOLVED' && <CheckCircle2 size={11} className="text-emerald-600" />}
                              {(ticket.status || 'OPEN').replace(/_/g, ' ')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Create New Ticket Modal */}
      {isCreateModalOpen && (
        <MaintenanceCreateModal
          onClose={() => setIsCreateModalOpen(false)}
          staffMembers={staffMembers}
          isOnline={isOnline}
        />
      )}

      {/* Ticket Detail / Updates / Edit Modal */}
      {selectedTicket && (
        <TicketDetailModal
          ticket={selectedTicket}
          initialNextStatus={pendingStatusChange}
          onClearPendingStatus={() => setPendingStatusChange(null)}
          onClose={closeTicketModal}
          staffMembers={staffMembers}
          formatStaffLabel={formatStaffLabel}
          canWrite={canWrite}
          canDelete={canDelete}
          isOnline={isOnline}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 5. NEW TICKET MODAL COMPONENT
// ---------------------------------------------------------------------------
function MaintenanceCreateModal({
  onClose,
  staffMembers,
  isOnline,
}: {
  onClose: () => void;
  staffMembers: StaffMemberSummary[];
  isOnline: boolean;
}) {
  const queryClient = useQueryClient();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: async (payload: any) => maintenanceService.saveTicket(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['maintenance_tickets'], refetchType: 'active' });
      toast.success('Maintenance ticket submitted successfully.');
      onClose();
    },
    onError: (err: any) => setErrorMsg(err.message || 'Failed to submit ticket.'),
  });

  const form = useForm({
    defaultValues: {
      title: '',
      location: '',
      category: 'ENCLOSURE REPAIR',
      priority: 'MEDIUM',
      due_date: '',
      assigned_to: '',
      temporary_action: '',
      description: '',
      status: 'OPEN',
    },
    onSubmit: async ({ value }) => {
      setErrorMsg(null);
      if (!value.title.trim()) {
        setErrorMsg('Please enter an issue title.');
        return;
      }
      if (!value.location.trim()) {
        setErrorMsg('Please enter a location or enclosure.');
        return;
      }
      if (!value.description.trim()) {
        setErrorMsg('Please provide a work description.');
        return;
      }

      await saveMutation.mutateAsync({
        title: value.title,
        location: value.location,
        category: value.category,
        priority: value.priority,
        due_date: value.due_date || null,
        assigned_to: value.assigned_to || null,
        temporary_action: value.temporary_action || null,
        description: value.description,
        status: value.status,
      });
    },
  });

  const inputClass =
    'w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs lg:text-sm font-bold text-slate-900 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all shadow-sm placeholder:text-slate-400';
  const labelClass = 'text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1.5 block';

  return (
    <div
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 font-sans overflow-y-auto custom-scrollbar"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl flex flex-col shadow-2xl relative overflow-hidden my-auto animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-slate-50 border-b border-slate-100 p-5 flex justify-between items-center z-20 shrink-0 rounded-t-2xl">
          <div>
            <h2 className="text-base lg:text-lg font-black text-slate-900 uppercase tracking-tight">
              Maintenance Request
            </h2>
            <p className="text-[10px] text-slate-500 font-bold uppercase tracking-widest mt-0.5">
              Enclosure &amp; infrastructure repair entry
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto max-h-[75vh]">
          <form
            id="maintenance-form"
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              form.handleSubmit();
            }}
            className="space-y-5"
          >
            {errorMsg && (
              <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs font-bold shadow-sm">
                {errorMsg}
              </div>
            )}

            <form.Field name="title">
              {(field) => (
                <div>
                  <label className={labelClass}>Issue Title *</label>
                  <input
                    type="text"
                    required
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    placeholder="E.g., Broken hinge on Aviary Gate 3"
                    className={inputClass}
                  />
                </div>
              )}
            </form.Field>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <form.Field name="location">
                {(field) => (
                  <div>
                    <label className={labelClass}>Location / Enclosure *</label>
                    <input
                      type="text"
                      required
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      placeholder="E.g., Aviary 4"
                      className={inputClass}
                    />
                  </div>
                )}
              </form.Field>

              <form.Field name="due_date">
                {(field) => (
                  <div>
                    <label className={labelClass}>Target Due Date (Optional)</label>
                    <input
                      type="date"
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                )}
              </form.Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <form.Field name="category">
                {(field) => (
                  <div>
                    <label className={labelClass}>Category *</label>
                    <select
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      className={inputClass}
                      required
                    >
                      <option value="ENCLOSURE REPAIR">Enclosure Repair</option>
                      <option value="PLUMBING">Plumbing &amp; Water Systems</option>
                      <option value="ELECTRICAL">Electrical &amp; Heating</option>
                      <option value="LANDSCAPING">Landscaping &amp; Fencing</option>
                      <option value="VEHICLE">Vehicle Maintenance</option>
                      <option value="GENERAL">General / Facility</option>
                    </select>
                  </div>
                )}
              </form.Field>

              <form.Field name="priority">
                {(field) => (
                  <div>
                    <label className={labelClass}>Priority Level *</label>
                    <select
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      className={inputClass}
                      required
                    >
                      <option value="LOW">LOW (Cosmetic / Non-Urgent)</option>
                      <option value="MEDIUM">MEDIUM (Standard Repair)</option>
                      <option value="HIGH">HIGH (Affects Operations)</option>
                      <option value="CRITICAL">CRITICAL (Animal Security / Health Risk)</option>
                    </select>
                  </div>
                )}
              </form.Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <form.Field name="assigned_to">
                {(field) => (
                  <div>
                    <label className={labelClass}>Assign Technician</label>
                    <select
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">-- Unassigned (Open Queue) --</option>
                      {staffMembers
                        .filter((staff) => !staff.is_deleted && staff.is_active !== false)
                        .map((staff) => (
                          <option key={staff.id} value={staff.id}>
                            {staff.name || staff.email} {staff.initials ? `(${staff.initials})` : ''}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </form.Field>

              <form.Field name="status">
                {(field) => (
                  <div>
                    <label className={labelClass}>Status *</label>
                    <select
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      className={inputClass}
                      required
                    >
                      <option value="OPEN">OPEN - New Ticket</option>
                      <option value="IN_PROGRESS">IN PROGRESS - Working</option>
                      <option value="WAITING_ON_PARTS">WAITING ON PARTS</option>
                      <option value="RESOLVED">RESOLVED - Completed</option>
                    </select>
                  </div>
                )}
              </form.Field>
            </div>

            <form.Field name="temporary_action">
              {(field) => (
                <div>
                  <label className={labelClass}>Immediate Make-Safe Action (Optional)</label>
                  <input
                    type="text"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    placeholder="E.g., Secured gate with carabiner / moved bird to Aviary 2"
                    className={inputClass}
                  />
                </div>
              )}
            </form.Field>

            <form.Field name="description">
              {(field) => (
                <div>
                  <label className={labelClass}>Work Description *</label>
                  <textarea
                    required
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    rows={3}
                    className={`${inputClass} resize-none h-24`}
                    placeholder="Provide precise details of the required repair..."
                  />
                </div>
              )}
            </form.Field>
          </form>
        </div>

        <div className="p-5 border-t border-slate-100 bg-slate-50 flex justify-end gap-3 z-20 shrink-0 rounded-b-2xl">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 text-xs font-bold uppercase tracking-widest text-slate-500 hover:text-slate-900 hover:bg-slate-200 rounded-xl transition-colors"
          >
            Cancel
          </button>
          <form.Subscribe selector={(state) => [state.canSubmit, state.isSubmitting]}>
            {([canSubmit, isSubmitting]) => (
              <button
                type="submit"
                form="maintenance-form"
                disabled={!isOnline || !canSubmit || (isSubmitting as boolean) || saveMutation.isPending}
                className="px-6 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 flex items-center gap-2 text-white font-black text-xs uppercase tracking-widest rounded-xl transition-all shadow-md active:scale-95"
              >
                {isSubmitting || saveMutation.isPending ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Save size={14} />
                )}
                <span>Submit Ticket</span>
              </button>
            )}
          </form.Subscribe>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 6. TICKET DETAIL, WORK LOG & EDIT MODAL
// ---------------------------------------------------------------------------
function TicketDetailModal({
  ticket,
  initialNextStatus,
  onClearPendingStatus,
  onClose,
  staffMembers,
  formatStaffLabel,
  canWrite,
  canDelete,
  isOnline,
}: {
  ticket: MaintenanceTicket;
  initialNextStatus: MaintenanceStatus | null;
  onClearPendingStatus: () => void;
  onClose: () => void;
  staffMembers: StaffMemberSummary[];
  formatStaffLabel: (id?: string | null, fallback?: string) => string;
  canWrite: boolean;
  canDelete: boolean;
  isOnline: boolean;
}) {
  const queryClient = useQueryClient();
  const noteInputRef = useRef<HTMLTextAreaElement>(null);

  const [activeTab, setActiveTab] = useState<'LOG' | 'EDIT'>('LOG');
  const [updateNote, setUpdateNote] = useState('');
  const [nextStatus, setNextStatus] = useState<MaintenanceStatus>(
    initialNextStatus ?? ticket.status
  );
  const [resolutionInput, setResolutionInput] = useState(ticket.resolution_notes || '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Sync status when ticket updates or user triggers status change from the grid
  useEffect(() => {
    setNextStatus(initialNextStatus ?? ticket.status);
    setResolutionInput(ticket.resolution_notes || '');
    if (initialNextStatus) {
      setActiveTab('LOG');
      setTimeout(() => noteInputRef.current?.focus(), 60);
    }
  }, [ticket.id, ticket.status, ticket.resolution_notes, initialNextStatus]);

  const addUpdateMutation = useMutation({
    mutationFn: async () =>
      maintenanceService.addTicketUpdate(ticket, {
        note: updateNote,
        newStatus: nextStatus,
        resolutionNotes: nextStatus === 'RESOLVED' ? resolutionInput : undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['maintenance_tickets'], refetchType: 'active' });
      setUpdateNote('');
      onClearPendingStatus();
      toast.success('Work log update saved.');
    },
    onError: (err: any) => setErrorMsg(err.message || 'Failed to add update.'),
  });

  const deleteMutation = useMutation({
    mutationFn: async () => maintenanceService.deleteTicket(ticket.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['maintenance_tickets'], refetchType: 'active' });
      toast.success('Ticket removed from log.');
      onClose();
    },
    onError: (err: any) => setErrorMsg(err.message || 'Failed to delete ticket.'),
  });

  const inputClass =
    'w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs lg:text-sm font-bold text-slate-900 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all shadow-sm placeholder:text-slate-400';
  const labelClass = 'text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1.5 block';

  const statusButtons: { id: MaintenanceStatus; label: string }[] = [
    { id: 'OPEN', label: 'Open' },
    { id: 'IN_PROGRESS', label: 'In Progress' },
    { id: 'WAITING_ON_PARTS', label: 'Waiting Parts' },
    { id: 'RESOLVED', label: 'Resolved' },
  ];

  const sortedUpdates = useMemo(() => {
    const list = Array.isArray(ticket.updates) ? [...ticket.updates] : [];
    return list.sort((a, b) => {
      const aTime = parseSafeDate(a.created_at)?.getTime() ?? 0;
      const bTime = parseSafeDate(b.created_at)?.getTime() ?? 0;
      return bTime - aTime;
    });
  }, [ticket.updates]);

  const isStatusPending = nextStatus !== ticket.status;
  const overdue = isTicketOverdue(ticket);

  return (
    <div
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 font-sans overflow-y-auto custom-scrollbar"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl flex flex-col shadow-2xl relative overflow-hidden my-auto animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-slate-50 border-b border-slate-200 p-5 flex justify-between items-start gap-4 shrink-0">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest border bg-white text-slate-700 border-slate-200">
                {ticket.category || 'GENERAL'}
              </span>
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest border ${getPriorityBadge(ticket.priority)}`}>
                {ticket.priority}
              </span>
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest border ${getStatusBadge(ticket.status)}`}>
                {ticket.status === 'RESOLVED' && <CheckCircle2 size={10} />}
                {ticket.status.replace(/_/g, ' ')}
              </span>
              {overdue && (
                <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[9px] font-black uppercase tracking-widest">
                  Overdue
                </span>
              )}
            </div>
            <h2 className="text-base lg:text-lg font-black text-slate-900 leading-snug">
              {ticket.title}
            </h2>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-bold text-slate-500">
              {ticket.location && (
                <span className="inline-flex items-center gap-1">
                  <MapPin size={12} className="text-slate-400" />
                  {ticket.location}
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                <UserCircle size={12} className="text-slate-400" />
                Logged by: {formatStaffLabel(ticket.reported_by, 'System')}
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock size={12} className="text-slate-400" />
                {formatSafeDate(ticket.created_at, 'dd MMM yyyy, HH:mm')}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-200 transition-colors shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="flex items-center gap-2 px-5 pt-3 bg-slate-50/70 border-b border-slate-200 shrink-0">
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setActiveTab('LOG');
            }}
            className={`px-4 py-2 text-xs font-black uppercase tracking-widest border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'LOG'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <MessageSquare size={13} />
            Work Log &amp; Status ({sortedUpdates.length})
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setActiveTab('EDIT');
              }}
              className={`px-4 py-2 text-xs font-black uppercase tracking-widest border-b-2 transition-colors flex items-center gap-1.5 ${
                activeTab === 'EDIT'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Pencil size={13} />
              Edit Ticket
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto max-h-[70vh] space-y-5">
          {errorMsg && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs font-bold">
              {errorMsg}
            </div>
          )}

          {activeTab === 'LOG' ? (
            <>
              {/* Fault Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-0.5">
                    Assigned Technician
                  </span>
                  <span className="font-bold text-slate-900 inline-flex items-center gap-1.5">
                    <HardHat size={13} className="text-blue-600" />
                    {formatStaffLabel(ticket.assigned_to)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-0.5">
                    Target Due Date
                  </span>
                  <span className={`font-bold inline-flex items-center gap-1.5 ${overdue ? 'text-rose-700' : 'text-slate-900'}`}>
                    <Calendar size={13} className={overdue ? 'text-rose-500' : 'text-slate-400'} />
                    {ticket.due_date ? formatSafeDate(ticket.due_date, 'dd MMM yyyy') : 'No Target Date'}
                  </span>
                </div>
                {ticket.description && (
                  <div className="sm:col-span-2 pt-2 border-t border-slate-200/80">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">
                      Fault Description
                    </span>
                    <p className="text-slate-700 font-medium leading-relaxed whitespace-pre-wrap">
                      {ticket.description}
                    </p>
                  </div>
                )}
              </div>

              {/* Immediate Make-Safe Action */}
              {ticket.temporary_action && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                  <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-amber-800 mb-1">
                    <ShieldAlert size={13} />
                    Immediate Make-Safe Action Taken
                  </div>
                  <p className="text-xs font-bold text-amber-950 leading-relaxed">
                    {ticket.temporary_action}
                  </p>
                </div>
              )}

              {/* Resolution / Sign-off Banner */}
              {(ticket.status === 'RESOLVED' || ticket.resolution_notes) && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-emerald-800">
                      <CheckCircle2 size={13} />
                      Work Carried Out / Sign-Off
                    </span>
                    {ticket.completed_at && (
                      <span className="text-[10px] font-bold text-emerald-700">
                        Signed off {formatSafeDate(ticket.completed_at, 'dd MMM yyyy, HH:mm')} by{' '}
                        {formatStaffLabel(ticket.completed_by, 'Staff')}
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-medium text-emerald-950 leading-relaxed whitespace-pre-wrap">
                    {ticket.resolution_notes || 'Marked as resolved without additional resolution notes.'}
                  </p>
                </div>
              )}

              {/* Add Progress Update Composer */}
              {canWrite && (
                <div
                  className={`border rounded-xl p-4 space-y-3 transition-colors ${
                    isStatusPending
                      ? 'bg-amber-50/60 border-amber-300'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-[10px] font-black text-slate-600 uppercase tracking-widest">
                      Post Progress Update &amp; Set Status *
                    </label>
                    <div className="flex flex-wrap gap-1">
                      {statusButtons.map((btn) => (
                        <button
                          key={btn.id}
                          type="button"
                          disabled={!isOnline}
                          onClick={() => {
                            setNextStatus(btn.id);
                            setTimeout(() => noteInputRef.current?.focus(), 20);
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-widest border transition-all disabled:opacity-40 ${
                            nextStatus === btn.id
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {btn.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {isStatusPending && (
                    <div className="text-[11px] font-bold text-amber-900 bg-amber-100/80 border border-amber-200 rounded-lg px-3 py-2">
                      Pending status change:{' '}
                      <span className="font-black uppercase">{ticket.status.replace(/_/g, ' ')}</span>
                      {' → '}
                      <span className="font-black uppercase">{nextStatus.replace(/_/g, ' ')}</span>.
                      Add a mandatory update note below and click <strong>Post Update</strong> to save.
                    </div>
                  )}

                  <textarea
                    ref={noteInputRef}
                    value={updateNote}
                    disabled={!isOnline}
                    onChange={(e) => setUpdateNote(e.target.value)}
                    rows={2}
                    placeholder="Mandatory update note (e.g., Ordered replacement weldmesh, arriving Thursday)..."
                    className={`${inputClass} bg-white resize-none`}
                  />

                  {nextStatus === 'RESOLVED' && (
                    <div>
                      <label className={labelClass}>Final Resolution / Work Carried Out</label>
                      <textarea
                        value={resolutionInput}
                        disabled={!isOnline}
                        onChange={(e) => setResolutionInput(e.target.value)}
                        rows={2}
                        placeholder="Summarise the permanent fix for the maintenance log book..."
                        className={`${inputClass} bg-white resize-none`}
                      />
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold text-slate-500">
                      {!updateNote.trim() ? 'Update note required to save' : 'Ready to post'}
                    </span>
                    <button
                      type="button"
                      disabled={!isOnline || !updateNote.trim() || addUpdateMutation.isPending}
                      onClick={() => {
                        setErrorMsg(null);
                        addUpdateMutation.mutate();
                      }}
                      className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 transition-all shadow-sm active:scale-95"
                    >
                      {addUpdateMutation.isPending ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Send size={12} />
                      )}
                      <span>{isStatusPending ? 'Save Status & Post Note' : 'Post Update'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Chronological Work Log Feed */}
              <div className="space-y-2.5">
                <h3 className="text-[10px] font-black text-slate-500 uppercase tracking-widest">
                  Chronological Activity Log
                </h3>
                {sortedUpdates.length === 0 ? (
                  <p className="text-xs font-medium text-slate-400 italic py-3">
                    No progress updates logged yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {sortedUpdates.map((entry) => (
                      <div
                        key={entry.id}
                        className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5 shadow-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-bold text-slate-500">
                          <span className="text-slate-800 font-black">
                            {formatStaffLabel(entry.author_id, 'Staff')}
                          </span>
                          <span>{formatSafeDate(entry.created_at, 'dd MMM yyyy, HH:mm')}</span>
                        </div>
                        {entry.status_to && (
                          <div className="inline-flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
                            {entry.status_from ? `${entry.status_from.replace(/_/g, ' ')} → ` : ''}
                            {entry.status_to.replace(/_/g, ' ')}
                          </div>
                        )}
                        <p className="text-xs font-medium text-slate-700 leading-relaxed whitespace-pre-wrap">
                          {entry.note}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Keyed child form guarantees fresh defaults whenever ticket updates */
            <EditTicketForm
              key={`${ticket.id}-${ticket.updated_at || ticket.created_at}`}
              ticket={ticket}
              staffMembers={staffMembers}
              isOnline={isOnline}
              onError={setErrorMsg}
              onSaved={() => {
                setErrorMsg(null);
                onClearPendingStatus();
                setActiveTab('LOG');
              }}
            />
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-3 shrink-0 rounded-b-2xl">
          <div>
            {canDelete && activeTab === 'EDIT' && (
              confirmDelete ? (
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-black text-rose-700 uppercase">Delete ticket?</span>
                  <button
                    type="button"
                    disabled={!isOnline || deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate()}
                    className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-lg text-[10px] font-black uppercase tracking-widest"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-2.5 py-1.5 text-[10px] font-bold text-slate-500 hover:text-slate-800"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-rose-600 hover:bg-rose-50 disabled:opacity-40 rounded-xl transition-colors"
                >
                  <Trash2 size={13} />
                  Delete
                </button>
              )
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold uppercase tracking-widest text-slate-500 hover:text-slate-900 hover:bg-slate-200 rounded-xl transition-colors"
            >
              Close
            </button>
            {activeTab === 'EDIT' && canWrite && (
              <button
                type="submit"
                form="edit-maintenance-form"
                disabled={!isOnline}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 flex items-center gap-2 text-white font-black text-xs uppercase tracking-widest rounded-xl transition-all shadow-md active:scale-95"
              >
                <Save size={14} />
                <span>Save Changes</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 7. KEYED EDIT FORM COMPONENT (Prevents Stale Form Overwrites)
// ---------------------------------------------------------------------------
function EditTicketForm({
  ticket,
  staffMembers,
  isOnline,
  onError,
  onSaved,
}: {
  ticket: MaintenanceTicket;
  staffMembers: StaffMemberSummary[];
  isOnline: boolean;
  onError: (msg: string | null) => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();

  const editMutation = useMutation({
    mutationFn: async ({ payload, updateNote }: { payload: any; updateNote: string }) =>
      maintenanceService.updateTicket(ticket.id, payload, ticket, updateNote),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['maintenance_tickets'], refetchType: 'active' });
      toast.success('Ticket updated and logged.');
      onSaved();
    },
    onError: (err: any) => onError(err.message || 'Failed to save changes.'),
  });

  const editForm = useForm({
    defaultValues: {
      title: ticket.title || '',
      location: ticket.location || '',
      category: ticket.category || 'ENCLOSURE REPAIR',
      priority: ticket.priority || 'MEDIUM',
      due_date: formatDateInputValue(ticket.due_date),
      assigned_to: ticket.assigned_to || '',
      status: ticket.status || 'OPEN',
      temporary_action: ticket.temporary_action || '',
      description: ticket.description || '',
      resolution_notes: ticket.resolution_notes || '',
      update_note: '',
    },
    onSubmit: async ({ value }) => {
      onError(null);
      if (!isOnline) {
        onError('You are offline. Reconnect to Wi-Fi to save changes.');
        return;
      }
      if (!value.title.trim()) {
        onError('Issue title cannot be empty.');
        return;
      }
      if (!value.location.trim()) {
        onError('Location / enclosure cannot be empty.');
        return;
      }
      if (!value.description.trim()) {
        onError('Work description cannot be empty.');
        return;
      }
      if (!value.update_note.trim()) {
        onError('Please enter an update note explaining what was changed.');
        return;
      }

      await editMutation.mutateAsync({
        payload: {
          title: value.title,
          location: value.location,
          category: value.category,
          priority: value.priority,
          due_date: value.due_date || null,
          assigned_to: value.assigned_to || null,
          status: value.status,
          temporary_action: value.temporary_action || null,
          description: value.description,
          resolution_notes: value.resolution_notes || null,
        },
        updateNote: value.update_note,
      });
    },
  });

  const inputClass =
    'w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs lg:text-sm font-bold text-slate-900 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all shadow-sm placeholder:text-slate-400';
  const labelClass = 'text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1.5 block';

  return (
    <form
      id="edit-maintenance-form"
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        editForm.handleSubmit();
      }}
      className="space-y-4"
    >
      <editForm.Field name="title">
        {(field) => (
          <div>
            <label className={labelClass}>Issue Title *</label>
            <input
              type="text"
              required
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
              className={inputClass}
            />
          </div>
        )}
      </editForm.Field>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <editForm.Field name="location">
          {(field) => (
            <div>
              <label className={labelClass}>Location / Enclosure *</label>
              <input
                type="text"
                required
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                className={inputClass}
              />
            </div>
          )}
        </editForm.Field>

        <editForm.Field name="due_date">
          {(field) => (
            <div>
              <label className={labelClass}>Target Due Date</label>
              <input
                type="date"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                className={inputClass}
              />
            </div>
          )}
        </editForm.Field>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <editForm.Field name="category">
          {(field) => (
            <div>
              <label className={labelClass}>Category *</label>
              <select
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                className={inputClass}
              >
                <option value="ENCLOSURE REPAIR">Enclosure Repair</option>
                <option value="PLUMBING">Plumbing &amp; Water Systems</option>
                <option value="ELECTRICAL">Electrical &amp; Heating</option>
                <option value="LANDSCAPING">Landscaping &amp; Fencing</option>
                <option value="VEHICLE">Vehicle Maintenance</option>
                <option value="GENERAL">General / Facility</option>
              </select>
            </div>
          )}
        </editForm.Field>

        <editForm.Field name="priority">
          {(field) => (
            <div>
              <label className={labelClass}>Priority Level *</label>
              <select
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                className={inputClass}
              >
                <option value="LOW">LOW (Cosmetic / Non-Urgent)</option>
                <option value="MEDIUM">MEDIUM (Standard Repair)</option>
                <option value="HIGH">HIGH (Affects Operations)</option>
                <option value="CRITICAL">CRITICAL (Animal Security / Health Risk)</option>
              </select>
            </div>
          )}
        </editForm.Field>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <editForm.Field name="assigned_to">
          {(field) => (
            <div>
              <label className={labelClass}>Assigned Technician</label>
              <select
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                className={inputClass}
              >
                <option value="">-- Unassigned (Open Queue) --</option>
                {staffMembers
                  .filter((staff) => !staff.is_deleted && staff.is_active !== false)
                  .map((staff) => (
                    <option key={staff.id} value={staff.id}>
                      {staff.name || staff.email} {staff.initials ? `(${staff.initials})` : ''}
                    </option>
                  ))}
              </select>
            </div>
          )}
        </editForm.Field>

        <editForm.Field name="status">
          {(field) => (
            <div>
              <label className={labelClass}>Status *</label>
              <select
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                className={inputClass}
              >
                <option value="OPEN">OPEN - New Ticket</option>
                <option value="IN_PROGRESS">IN PROGRESS - Working</option>
                <option value="WAITING_ON_PARTS">WAITING ON PARTS</option>
                <option value="RESOLVED">RESOLVED - Completed</option>
              </select>
            </div>
          )}
        </editForm.Field>
      </div>

      <editForm.Field name="temporary_action">
        {(field) => (
          <div>
            <label className={labelClass}>Immediate Make-Safe Action</label>
            <input
              type="text"
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
              className={inputClass}
              placeholder="Temporary containment or safety measures taken..."
            />
          </div>
        )}
      </editForm.Field>

      <editForm.Field name="description">
        {(field) => (
          <div>
            <label className={labelClass}>Work Description *</label>
            <textarea
              required
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
              rows={3}
              className={`${inputClass} resize-none`}
            />
          </div>
        )}
      </editForm.Field>

      <editForm.Field name="resolution_notes">
        {(field) => (
          <div>
            <label className={labelClass}>Resolution / Work Carried Out</label>
            <textarea
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
              rows={2}
              className={`${inputClass} resize-none`}
              placeholder="Details of the completed repair..."
            />
          </div>
        )}
      </editForm.Field>

      {/* Mandatory Update Note for Audit Trail */}
      <editForm.Field name="update_note">
        {(field) => (
          <div className="bg-amber-50/70 border border-amber-300 rounded-xl p-4">
            <label className="text-[10px] font-black text-amber-900 uppercase tracking-widest mb-1.5 block">
              Update Note / Reason for Edit *
            </label>
            <textarea
              required
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
              rows={2}
              className={`${inputClass} bg-white resize-none`}
              placeholder="Required: describe what changed (e.g., Reassigned to Dave, pushed target date back for parts)..."
            />
          </div>
        )}
      </editForm.Field>

      {editMutation.isPending && (
        <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
          <Loader2 size={14} className="animate-spin text-blue-600" />
          <span>Saving changes...</span>
        </div>
      )}
    </form>
  );
}

export default MaintenanceTicketsPage;