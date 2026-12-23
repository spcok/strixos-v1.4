import { supabase } from '../lib/supabase';

export type MaintenanceStatus = 'OPEN' | 'IN_PROGRESS' | 'WAITING_ON_PARTS' | 'RESOLVED';
export type MaintenancePriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface MaintenanceUpdateEntry {
  id: string;
  author_id: string | null;
  note: string;
  status_from?: MaintenanceStatus | null;
  status_to?: MaintenanceStatus | null;
  created_at: string;
}

export interface MaintenanceTicket {
  id: string;
  title: string;
  description: string | null;
  category: string;
  status: MaintenanceStatus;
  priority: MaintenancePriority;
  reported_by: string | null;
  assigned_to: string | null;
  location: string | null;
  due_date: string | null;
  temporary_action: string | null;
  resolution_notes: string | null;
  completed_at: string | null;
  completed_by: string | null;
  updates: MaintenanceUpdateEntry[];
  is_deleted: boolean;
  created_at: string;
  updated_at: string | null;
  _modified: string | null;
}

export interface StaffMemberSummary {
  id: string;
  name: string | null;
  email: string | null;
  initials: string | null;
  role: string | null;
  is_deleted: boolean | null;
  is_active: boolean | null;
}

export interface SaveTicketPayload {
  title: string;
  location?: string | null;
  category: string;
  priority: MaintenancePriority | string;
  due_date?: string | null;
  assigned_to?: string | null;
  description?: string | null;
  temporary_action?: string | null;
  resolution_notes?: string | null;
  status?: MaintenanceStatus | string;
}

const VALID_STATUSES = new Set<MaintenanceStatus>([
  'OPEN',
  'IN_PROGRESS',
  'WAITING_ON_PARTS',
  'RESOLVED',
]);

const VALID_PRIORITIES = new Set<MaintenancePriority>([
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL',
]);

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function assertOnline(): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'You are currently offline. Reconnect to Wi-Fi before creating or updating maintenance tickets.'
    );
  }
}

function sanitizeText(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function sanitizeUuid(value?: string | null): string | null {
  const clean = sanitizeText(value);
  if (!clean) return null;
  return UUID_REGEX.test(clean) ? clean : null;
}

function sanitizeIsoDate(value?: string | null): string | null {
  const clean = sanitizeText(value);
  if (!clean) return null;
  // Store date-only inputs at midday UTC to prevent timezone day-shifting
  if (DATE_ONLY_REGEX.test(clean)) {
    const parsed = new Date(`${clean}T12:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  const parsed = new Date(clean);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function normalizeStatus(value?: string | null): MaintenanceStatus {
  const upper = (value || 'OPEN').toUpperCase() as MaintenanceStatus;
  return VALID_STATUSES.has(upper) ? upper : 'OPEN';
}

function normalizePriority(value?: string | null): MaintenancePriority {
  const upper = (value || 'MEDIUM').toUpperCase() as MaintenancePriority;
  return VALID_PRIORITIES.has(upper) ? upper : 'MEDIUM';
}

function normalizeTicket(row: any): MaintenanceTicket {
  return {
    id: row.id,
    title: row.title || '',
    description: row.description ?? null,
    category: row.category || 'GENERAL',
    status: normalizeStatus(row.status),
    priority: normalizePriority(row.priority),
    reported_by: row.reported_by ?? null,
    assigned_to: row.assigned_to ?? null,
    location: row.location ?? null,
    due_date: row.due_date ?? null,
    temporary_action: row.temporary_action ?? null,
    resolution_notes: row.resolution_notes ?? null,
    completed_at: row.completed_at ?? null,
    completed_by: row.completed_by ?? null,
    updates: Array.isArray(row.updates) ? row.updates : [],
    is_deleted: Boolean(row.is_deleted),
    created_at: row.created_at,
    updated_at: row.updated_at ?? null,
    _modified: row._modified ?? null,
  };
}

async function getCurrentUserId(): Promise<string | null> {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const sessionUserId = sessionData?.session?.user?.id;
    if (sessionUserId) return sessionUserId;

    const { data: userData } = await supabase.auth.getUser();
    return userData?.user?.id ?? null;
  } catch {
    return null;
  }
}

function makeUpdateId(): string {
  return `upd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function fetchLatestTicketState(
  ticketId: string,
  fallback?: Pick<MaintenanceTicket, 'status' | 'updates'> & {
    completed_at?: string | null;
    completed_by?: string | null;
  }
): Promise<{
  status: MaintenanceStatus;
  updates: MaintenanceUpdateEntry[];
  completed_at: string | null;
  completed_by: string | null;
}> {
  const { data, error } = await supabase
    .from('maintenance_tickets')
    .select('status, updates, completed_at, completed_by')
    .eq('id', ticketId)
    .maybeSingle();

  if (!error && data) {
    return {
      status: normalizeStatus(data.status),
      updates: Array.isArray(data.updates) ? data.updates : [],
      completed_at: data.completed_at ?? null,
      completed_by: data.completed_by ?? null,
    };
  }

  return {
    status: normalizeStatus(fallback?.status),
    updates: Array.isArray(fallback?.updates) ? fallback.updates : [],
    completed_at: fallback?.completed_at ?? null,
    completed_by: fallback?.completed_by ?? null,
  };
}

export const maintenanceService = {
  async getTickets(): Promise<MaintenanceTicket[]> {
    const { data, error } = await supabase
      .from('maintenance_tickets')
      .select('*')
      .or('is_deleted.is.null,is_deleted.eq.false')
      .order('created_at', { ascending: false });

    if (error) throw error;
    return (data || []).map(normalizeTicket);
  },

  async getStaffMembers(): Promise<StaffMemberSummary[]> {
    const { data, error } = await supabase
      .from('users')
      .select('id, name, email, initials, role, is_deleted, is_active')
      .order('name', { ascending: true });

    if (error) throw error;
    return (data || []) as StaffMemberSummary[];
  },

  async saveTicket(payload: SaveTicketPayload): Promise<MaintenanceTicket> {
    assertOnline();

    const cleanTitle = sanitizeText(payload.title);
    if (!cleanTitle) {
      throw new Error('Issue title is required.');
    }

    const now = new Date().toISOString();
    const userId = await getCurrentUserId();
    const status = normalizeStatus(payload.status);
    const isResolved = status === 'RESOLVED';

    const insertRow = {
      title: cleanTitle,
      location: sanitizeText(payload.location),
      category: sanitizeText(payload.category) || 'GENERAL',
      priority: normalizePriority(payload.priority),
      due_date: sanitizeIsoDate(payload.due_date),
      assigned_to: sanitizeUuid(payload.assigned_to),
      description: sanitizeText(payload.description),
      temporary_action: sanitizeText(payload.temporary_action),
      resolution_notes: sanitizeText(payload.resolution_notes),
      status,
      reported_by: userId,
      completed_at: isResolved ? now : null,
      completed_by: isResolved ? userId : null,
      updates: [],
      is_deleted: false,
      updated_at: now,
      _modified: now,
    };

    const { data, error } = await supabase
      .from('maintenance_tickets')
      .insert(insertRow)
      .select('*')
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      throw new Error(
        'Ticket was not saved. Check your Supabase RLS INSERT/SELECT policy on maintenance_tickets.'
      );
    }

    return normalizeTicket(data);
  },

  async updateTicket(
    ticketId: string,
    payload: Partial<SaveTicketPayload>,
    currentTicket?: Pick<MaintenanceTicket, 'status' | 'updates'> & {
      completed_at?: string | null;
      completed_by?: string | null;
    },
    updateNote?: string
  ): Promise<MaintenanceTicket> {
    assertOnline();

    const cleanNote = sanitizeText(updateNote);
    if (!cleanNote) {
      throw new Error('An update note is required whenever a ticket is modified.');
    }

    const now = new Date().toISOString();
    const userId = await getCurrentUserId();
    const latest = await fetchLatestTicketState(ticketId, currentTicket);

    const updateData: Record<string, any> = {
      updated_at: now,
      _modified: now,
    };

    if (payload.title !== undefined) {
      const cleanTitle = sanitizeText(payload.title);
      if (!cleanTitle) throw new Error('Issue title cannot be empty.');
      updateData.title = cleanTitle;
    }
    if (payload.location !== undefined) {
      updateData.location = sanitizeText(payload.location);
    }
    if (payload.category !== undefined) {
      updateData.category = sanitizeText(payload.category) || 'GENERAL';
    }
    if (payload.priority !== undefined) {
      updateData.priority = normalizePriority(payload.priority);
    }
    if (payload.due_date !== undefined) {
      updateData.due_date = sanitizeIsoDate(payload.due_date);
    }
    if (payload.assigned_to !== undefined) {
      updateData.assigned_to = sanitizeUuid(payload.assigned_to);
    }
    if (payload.description !== undefined) {
      updateData.description = sanitizeText(payload.description);
    }
    if (payload.temporary_action !== undefined) {
      updateData.temporary_action = sanitizeText(payload.temporary_action);
    }
    if (payload.resolution_notes !== undefined) {
      updateData.resolution_notes = sanitizeText(payload.resolution_notes);
    }

    const nextStatus =
      payload.status !== undefined ? normalizeStatus(payload.status) : latest.status;
    const statusChanged = latest.status !== nextStatus;

    if (payload.status !== undefined) {
      updateData.status = nextStatus;

      // Preserve existing sign-off if editing an already-resolved ticket
      if (nextStatus === 'RESOLVED' && (latest.status !== 'RESOLVED' || !latest.completed_at)) {
        updateData.completed_at = now;
        updateData.completed_by = userId;
      } else if (latest.status === 'RESOLVED' && nextStatus !== 'RESOLVED') {
        updateData.completed_at = null;
        updateData.completed_by = null;
      }
    }

    const entry: MaintenanceUpdateEntry = {
      id: makeUpdateId(),
      author_id: userId,
      note: cleanNote,
      status_from: statusChanged ? latest.status : null,
      status_to: statusChanged ? nextStatus : null,
      created_at: now,
    };
    updateData.updates = [...latest.updates, entry];

    const { data, error } = await supabase
      .from('maintenance_tickets')
      .update(updateData)
      .eq('id', ticketId)
      .select('*')
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      throw new Error(
        'Ticket update was blocked or ticket not found. Check your Supabase RLS UPDATE policy on maintenance_tickets.'
      );
    }

    return normalizeTicket(data);
  },

  async addTicketUpdate(
    ticket: MaintenanceTicket,
    params: {
      note: string;
      newStatus?: MaintenanceStatus;
      resolutionNotes?: string;
    }
  ): Promise<MaintenanceTicket> {
    assertOnline();

    const cleanNote = sanitizeText(params.note);
    if (!cleanNote) {
      throw new Error('Please enter an update note before saving.');
    }

    const now = new Date().toISOString();
    const userId = await getCurrentUserId();
    const latest = await fetchLatestTicketState(ticket.id, ticket);

    const nextStatus = params.newStatus ? normalizeStatus(params.newStatus) : latest.status;
    const statusChanged = nextStatus !== latest.status;

    const entry: MaintenanceUpdateEntry = {
      id: makeUpdateId(),
      author_id: userId,
      note: cleanNote,
      status_from: statusChanged ? latest.status : null,
      status_to: statusChanged ? nextStatus : null,
      created_at: now,
    };

    const updateData: Record<string, any> = {
      updates: [...latest.updates, entry],
      status: nextStatus,
      updated_at: now,
      _modified: now,
    };

    if (params.resolutionNotes !== undefined) {
      updateData.resolution_notes = sanitizeText(params.resolutionNotes);
    }

    if (nextStatus === 'RESOLVED' && (latest.status !== 'RESOLVED' || !latest.completed_at)) {
      updateData.completed_at = now;
      updateData.completed_by = userId;
    } else if (nextStatus !== 'RESOLVED' && latest.status === 'RESOLVED') {
      updateData.completed_at = null;
      updateData.completed_by = null;
    }

    const { data, error } = await supabase
      .from('maintenance_tickets')
      .update(updateData)
      .eq('id', ticket.id)
      .select('*')
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      throw new Error(
        'Progress update was blocked or ticket not found. Check your Supabase RLS UPDATE policy on maintenance_tickets.'
      );
    }

    return normalizeTicket(data);
  },

  async deleteTicket(ticketId: string): Promise<void> {
    assertOnline();

    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from('maintenance_tickets')
      .update({ is_deleted: true, updated_at: now, _modified: now })
      .eq('id', ticketId)
      .select('id')
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      throw new Error(
        'Ticket delete was blocked or ticket not found. Check your Supabase RLS UPDATE policy on maintenance_tickets.'
      );
    }
  },
};