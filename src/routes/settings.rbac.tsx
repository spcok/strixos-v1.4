import React, { useState, useMemo, useEffect } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { 
  ShieldCheck, 
  Save, 
  Loader2, 
  Users, 
  Sliders, 
  RotateCcw, 
  Search 
} from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';

export const Route = createFileRoute('/settings/rbac')({
  component: RbacSettings,
});

export interface PermissionModule {
  module: string;
  description: string;
  actions: { key: string; label: string; description?: string }[];
}

export const RBAC_MODULES: PermissionModule[] = [
  {
    module: 'Husbandry & Welfare',
    description: 'Daily care logs, rounds checklists, feeding schedules, and compliance audits',
    actions: [
      { key: 'husbandry:logs_view', label: 'View Daily Care Logs' },
      { key: 'husbandry:logs_write', label: 'Create & Update Daily Care Logs' },
      { key: 'husbandry:rounds_view', label: 'View Daily Care Rounds' },
      { key: 'husbandry:rounds_log', label: 'Complete Daily Care Rounds Checklist' },
      { key: 'husbandry:feeding_view', label: 'View Feeding Schedules & Diets' },
      { key: 'husbandry:feeding_manage', label: 'Manage Feeding Configurations' },
      { key: 'husbandry:compliance_view', label: 'View Compliance & Missing Records' },
      { key: 'husbandry:import', label: 'Access Historical Log Importer' },
    ],
  },
  {
    module: 'Animal Collection & Specimens',
    description: 'Animal directory, biological profile cards, and statutory certificates',
    actions: [
      { key: 'animals:view', label: 'View Animal Directory & Profiles' },
      { key: 'animals:edit', label: 'Edit Specimen Details & Targets' },
      { key: 'animals:manage', label: 'Decommission & Disposition Records' },
      { key: 'documents:view', label: 'View Statutory CITES & Article 10' },
      { key: 'documents:manage', label: 'Upload & Delete Legal Certificates' },
    ],
  },
  {
    module: 'Clinical & Veterinary Care',
    description: 'Medical history, Digital MAR, isolation ward, and mortality ledger',
    actions: [
      { key: 'clinical:records_view', label: 'View Medical Records & Consultations' },
      { key: 'clinical:records_write', label: 'Log Observations & Treatments' },
      { key: 'clinical:mar_view', label: 'View Digital MAR Charts' },
      { key: 'clinical:mar_sign', label: 'Sign Off Medication Doses on MAR' },
      { key: 'clinical:isolation_view', label: 'View Isolation Ward & Quarantine' },
      { key: 'clinical:isolation_manage', label: 'Manage Quarantine Admissions/Discharges' },
      { key: 'clinical:mortality_view', label: 'View Mortality Ledger' },
      { key: 'clinical:mortality_write', label: 'Record Clinical Mortality & Necropsy' },
      { key: 'clinical:prescribe', label: 'Prescribe Regimens & Controlled Drugs' },
    ],
  },
  {
    module: 'Operations, Logistics & Calendar',
    description: 'Operational schedule, assigned flight blocks, event bookings, and vouchers',
    actions: [
      { key: 'calendar:view_schedule', label: 'View Calendar Slots & Blocks (Tier 3: Basic)' },
      { key: 'calendar:view_assigned', label: 'View Assigned Event Details (Tier 2: Keeper)' },
      { key: 'events:manage', label: 'Full Event Manager & Client PII (Tier 1: Full)' },
      { key: 'vouchers:view', label: 'View Experience Vouchers Directory' },
      { key: 'vouchers:scan', label: 'Scan & Redeem Gate Tickets' },
      { key: 'vouchers:manage', label: 'Issue, Refund & Override Vouchers' },
      { key: 'transfers:internal', label: 'Log Internal Enclosure Moves' },
      { key: 'transfers:external', label: 'Execute Institutional Transfers' },
    ],
  },
  {
    module: 'Safety & Facilities',
    description: 'Safety drills, incident investigations, first aid, and maintenance tickets',
    actions: [
      { key: 'safety:drills_view', label: 'View Safety Drills Schedule' },
      { key: 'safety:drills_log', label: 'Submit Safety Drill Logs' },
      { key: 'safety:incidents_view', label: 'View Incident Reports Register' },
      { key: 'safety:incidents_log', label: 'Submit New Incident Reports' },
      { key: 'safety:incidents_manage', label: 'Investigate & Resolve Incident Tickets' },
      { key: 'safety:firstaid_view', label: 'View First Aid Records' },
      { key: 'safety:firstaid_log', label: 'Record First Aid Interventions' },
      { key: 'safety:maintenance_view', label: 'View Maintenance Work Orders' },
      { key: 'safety:maintenance_manage', label: 'Submit & Resolve Maintenance Tickets' },
    ],
  },
  {
    module: 'Staff Hub & Timesheets',
    description: 'Master shift rotas, personal hours, and time-off requests',
    actions: [
      { key: 'rota:view', label: 'View Master Staff Rota' },
      { key: 'rota:manage', label: 'Manage Rota & Shift Allocations' },
      { key: 'shifts:view_self', label: 'View Personal Assigned Shifts' },
      { key: 'timesheet:self', label: 'Log Personal Timesheets' },
      { key: 'timesheet:manage', label: 'Review & Approve Staff Timesheets' },
      { key: 'leave:view', label: 'View Time-Off & Leave Calendar' },
      { key: 'leave:approve', label: 'Authorize Staff Leave Requests' },
    ],
  },
  {
    module: 'System Governance & Administration',
    description: 'User access control, institutional settings, and ledger intelligence',
    actions: [
      { key: 'rbac:manage', label: 'Manage RBAC Matrix & Overrides' },
      { key: 'admin:users', label: 'Manage Staff Directory & Role Assignments' },
      { key: 'admin:settings', label: 'Modify Center Settings & Taxa Lists' },
      { key: 'reports:view', label: 'Access Commercial Reports & Ledgers' },
    ],
  },
];

const ROLES = ['VOLUNTEER', 'KEEPER', 'SENIOR_KEEPER', 'DIRECTOR', 'ADMIN'] as const;
type AppRole = typeof ROLES[number];

export function RbacSettings() {
  const queryClient = useQueryClient();
  const { profile } = useAuth();

  const [activeTab, setActiveTab] = useState<'ROLES' | 'USERS'>('ROLES');
  const [selectedRole, setSelectedRole] = useState<AppRole>('KEEPER');
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [permissionSearch, setPermissionSearch] = useState('');

  // Local draft changes: role -> Set of perm keys
  const [draftMatrix, setDraftMatrix] = useState<Record<string, Set<string>>>({});
  const [hasUnsavedRoleChanges, setHasUnsavedRoleChanges] = useState(false);

  // 1. Fetch Role Baselines (NO inline = [] default to prevent reference recreation)
  const { data: dbRolePerms, isLoading: isLoadingRolePerms } = useQuery({
    queryKey: ['rbac_role_permissions_all'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('rbac_role_permissions')
        .select('role, permission_key');
      if (error) throw error;
      return (data || []) as { role: string; permission_key: string }[];
    },
    staleTime: 1000 * 60 * 5,
  });

  // 2. Fetch Active Staff Directory
  const { data: staffUsers = [] } = useQuery({
    queryKey: ['rbac_staff_directory_list'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('users')
        .select('id, name, email, role, is_active')
        .eq('is_active', true)
        .order('name');
      if (error) throw error;
      return data || [];
    },
    staleTime: 1000 * 60 * 10,
  });

  // 3. Fetch Overrides for Selected Staff Member
  const { data: userOverrides = [], isLoading: isLoadingUserOverrides } = useQuery({
    queryKey: ['rbac_user_overrides', selectedUserId],
    queryFn: async () => {
      if (!selectedUserId) return [];
      const { data, error } = await supabase
        .from('user_permission_overrides')
        .select('*')
        .eq('user_id', selectedUserId);
      if (error) throw error;
      return data || [];
    },
    enabled: Boolean(selectedUserId),
  });

  // Hydrate draftMatrix ONCE when data actually arrives from Supabase
  useEffect(() => {
    if (!dbRolePerms) return; // Guard: Never run while undefined

    const hydrated: Record<string, Set<string>> = {
      VOLUNTEER: new Set(),
      KEEPER: new Set(),
      SENIOR_KEEPER: new Set(),
      DIRECTOR: new Set(['*']),
      ADMIN: new Set(['*']),
    };

    dbRolePerms.forEach((row) => {
      const r = (row.role || '').toUpperCase().trim();
      if (!hydrated[r]) hydrated[r] = new Set();
      hydrated[r].add(row.permission_key);
    });

    setDraftMatrix(hydrated);
    setHasUnsavedRoleChanges(false);
  }, [dbRolePerms]);

  const selectedUser = useMemo(() => {
    return staffUsers.find((u) => u.id === selectedUserId) || null;
  }, [staffUsers, selectedUserId]);

  // Differential Save Mutation
  const saveRoleMatrixMutation = useMutation({
    mutationFn: async () => {
      if (selectedRole === 'DIRECTOR' || selectedRole === 'ADMIN') {
        toast.info('Directors and Admins hold full unrestricted root clearance (*).');
        return;
      }

      const activePerms = Array.from(draftMatrix[selectedRole] || []);

      const { data: existingRows, error: fetchErr } = await supabase
        .from('rbac_role_permissions')
        .select('permission_key')
        .eq('role', selectedRole);

      if (fetchErr) throw fetchErr;

      const existingKeys = new Set((existingRows || []).map((r) => r.permission_key));
      const targetKeys = new Set(activePerms);

      const keysToDelete = Array.from(existingKeys).filter((k) => !targetKeys.has(k));
      const keysToAdd = Array.from(targetKeys).filter((k) => !existingKeys.has(k));

      if (keysToDelete.length > 0) {
        const { error: delError } = await supabase
          .from('rbac_role_permissions')
          .delete()
          .eq('role', selectedRole)
          .in('permission_key', keysToDelete);

        if (delError) throw delError;
      }

      if (keysToAdd.length > 0) {
        const payload = keysToAdd.map((k) => ({
          role: selectedRole,
          permission_key: k,
        }));

        const { error: insError } = await supabase
          .from('rbac_role_permissions')
          .upsert(payload, { onConflict: 'role,permission_key', ignoreDuplicates: true });

        if (insError) throw insError;
      }
    },
    onSuccess: () => {
      toast.success(`Role matrix saved for ${selectedRole.replace('_', ' ')}.`);
      setHasUnsavedRoleChanges(false);
      queryClient.invalidateQueries({ queryKey: ['rbac_role_permissions_all'] });
      queryClient.invalidateQueries({ queryKey: ['rbac_permissions'] });
    },
    onError: (err: any) => {
      toast.error(`Save failed: ${err.message}`);
    },
  });

  const setUserOverrideMutation = useMutation({
    mutationFn: async ({
      userId,
      permissionKey,
      action,
    }: {
      userId: string;
      permissionKey: string;
      action: 'GRANT' | 'REVOKE' | 'CLEAR';
    }) => {
      if (action === 'CLEAR') {
        const { error } = await supabase
          .from('user_permission_overrides')
          .delete()
          .eq('user_id', userId)
          .eq('permission_key', permissionKey);
        if (error) throw error;
      } else {
        const isGranted = action === 'GRANT';
        const { error } = await supabase
          .from('user_permission_overrides')
          .upsert(
            {
              user_id: userId,
              permission_key: permissionKey,
              is_granted: isGranted,
              granted_by: profile?.id || null,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'user_id,permission_key' }
          );
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rbac_user_overrides', selectedUserId] });
      queryClient.invalidateQueries({ queryKey: ['rbac_permissions'] });
      toast.success('Staff override updated.');
    },
    onError: (err: any) => {
      toast.error(`Override update failed: ${err.message}`);
    },
  });

  const handleRoleToggle = (role: string, permKey: string) => {
    if (role === 'DIRECTOR' || role === 'ADMIN') return;

    setDraftMatrix((prev) => {
      const currentSet = new Set(prev[role] || []);
      if (currentSet.has(permKey)) {
        currentSet.delete(permKey);
      } else {
        currentSet.add(permKey);
      }
      return { ...prev, [role]: currentSet };
    });
    setHasUnsavedRoleChanges(true);
  };

  const isRoleChecked = (role: string, permKey: string): boolean => {
    if (role === 'DIRECTOR' || role === 'ADMIN') return true;
    if (draftMatrix[role]) {
      return Boolean(draftMatrix[role].has(permKey));
    }
    return Boolean(
      dbRolePerms?.some(
        (r) => r.role.toUpperCase().trim() === role && r.permission_key === permKey
      )
    );
  };

  const getUserOverrideState = (permKey: string): 'GRANTED' | 'REVOKED' | 'INHERITED' => {
    const override = userOverrides.find((o) => o.permission_key === permKey);
    if (!override) return 'INHERITED';
    return override.is_granted ? 'GRANTED' : 'REVOKED';
  };

  const isUserEffectiveAllowed = (permKey: string): boolean => {
    if (!selectedUser) return false;
    const userRole = (selectedUser.role || '').toUpperCase().trim();
    if (['DIRECTOR', 'ADMIN'].includes(userRole)) return true;

    const overrideState = getUserOverrideState(permKey);
    if (overrideState === 'REVOKED') return false;
    if (overrideState === 'GRANTED') return true;

    return isRoleChecked(userRole, permKey);
  };

  const filteredModules = useMemo(() => {
    const q = permissionSearch.toLowerCase().trim();
    if (!q) return RBAC_MODULES;

    return RBAC_MODULES.map((mod) => {
      const matchingActions = mod.actions.filter(
        (act) =>
          act.key.toLowerCase().includes(q) ||
          act.label.toLowerCase().includes(q) ||
          mod.module.toLowerCase().includes(q)
      );
      return {
        ...mod,
        actions: matchingActions,
      };
    }).filter((mod) => mod.actions.length > 0);
  }, [permissionSearch]);

  const isRootRoleSelected = selectedRole === 'DIRECTOR' || selectedRole === 'ADMIN';

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-16 font-sans text-left">
      
      {/* HEADER DECK */}
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
        <div>
          <h1 className="text-xl font-black text-slate-900 uppercase tracking-tight flex items-center gap-2">
            <ShieldCheck className="text-emerald-500" size={24} />
            Role-Based Access Control (RBAC)
          </h1>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Configure baseline role permissions and assign granular individual staff overrides.
          </p>
        </div>

        {/* Tab Switcher & Save Button */}
        <div className="flex items-center gap-2">
          <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setActiveTab('ROLES')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all cursor-pointer ${
                activeTab === 'ROLES' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Sliders size={13} />
              <span>Role Matrix</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('USERS')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all cursor-pointer ${
                activeTab === 'USERS' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Users size={13} />
              <span>Staff Overrides</span>
            </button>
          </div>

          {activeTab === 'ROLES' && (
            <button
              type="button"
              onClick={() => saveRoleMatrixMutation.mutate()}
              disabled={saveRoleMatrixMutation.isPending || isLoadingRolePerms || isRootRoleSelected || !hasUnsavedRoleChanges}
              className={`flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all shadow-xs cursor-pointer ${
                hasUnsavedRoleChanges
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white animate-pulse'
                  : 'bg-slate-100 text-slate-400 cursor-not-allowed'
              }`}
            >
              {saveRoleMatrixMutation.isPending ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
              Save Matrix
            </button>
          )}
        </div>
      </div>

      {/* FILTER & SELECTOR BAR */}
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
          <input
            type="text"
            placeholder="Search permissions or modules..."
            value={permissionSearch}
            onChange={(e) => setPermissionSearch(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 outline-none focus:ring-2 focus:ring-slate-900"
          />
        </div>

        {activeTab === 'USERS' && (
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Select Staff:</span>
            <select
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none cursor-pointer"
            >
              <option value="">-- Choose Staff Member --</option>
              {staffUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.role})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* VIEW 1: ROLE MATRIX */}
      {activeTab === 'ROLES' && (
        <div className="space-y-4">
          <div className="flex gap-2 overflow-x-auto pb-1 custom-scrollbar">
            {ROLES.map((role) => (
              <button
                key={role}
                type="button"
                onClick={() => setSelectedRole(role)}
                className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all cursor-pointer shadow-xs ${
                  selectedRole === role
                    ? 'bg-slate-900 text-white border border-slate-800'
                    : 'bg-white text-slate-600 hover:bg-slate-50 border border-slate-200'
                }`}
              >
                {role.replace('_', ' ')}
              </button>
            ))}
          </div>

          {isLoadingRolePerms ? (
            <div className="flex flex-col items-center justify-center py-20 gap-3">
              <Loader2 className="animate-spin text-emerald-500 w-8 h-8" />
              <span className="text-xs font-black uppercase tracking-widest text-slate-400">
                Hydrating Matrix Permissions...
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredModules.map((mod) => (
                <div key={mod.module} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
                  <div>
                    <h3 className="text-sm font-black text-slate-900 uppercase tracking-tight">{mod.module}</h3>
                    <p className="text-[11px] text-slate-500 font-medium leading-relaxed">{mod.description}</p>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    {mod.actions.map((act) => {
                      const isChecked = isRoleChecked(selectedRole, act.key);

                      return (
                        <label
                          key={act.key}
                          className={`flex items-start gap-3 p-2.5 rounded-xl border transition-all ${
                            isRootRoleSelected ? 'cursor-default opacity-80' : 'cursor-pointer'
                          } ${
                            isChecked
                              ? 'bg-emerald-50/60 border-emerald-200 text-slate-900'
                              : 'bg-slate-50/50 border-slate-200 text-slate-600 hover:bg-slate-100/50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={isRootRoleSelected}
                            onChange={() => handleRoleToggle(selectedRole, act.key)}
                            className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer disabled:cursor-default"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-1">
                              <p className="text-xs font-bold leading-tight">{act.label}</p>
                              {isRootRoleSelected && (
                                <span className="text-[9px] font-black uppercase tracking-wider text-purple-600 bg-purple-50 px-1.5 py-0.2 rounded border border-purple-200">
                                  Root Access (*)
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] font-mono text-slate-400 mt-0.5">{act.key}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: INDIVIDUAL STAFF OVERRIDES */}
      {activeTab === 'USERS' && (
        <div className="space-y-4">
          {!selectedUserId ? (
            <div className="bg-white p-12 rounded-2xl border border-slate-200 text-center space-y-2">
              <Users size={32} className="mx-auto text-slate-300 mb-1" />
              <h3 className="text-sm font-black uppercase tracking-wider text-slate-700">
                No Staff Member Selected
              </h3>
              <p className="text-xs text-slate-400 max-w-sm mx-auto">
                Select a staff member from the dropdown above to grant individual permissions without altering their general role.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-4 bg-white border border-slate-200 rounded-2xl flex flex-col sm:flex-row justify-between sm:items-center gap-3 shadow-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-black text-slate-900">{selectedUser?.name}</h3>
                    <span className="px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-slate-100 text-slate-700 border border-slate-200">
                      Baseline Role: {selectedUser?.role?.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 font-mono mt-0.5">{selectedUser?.email}</p>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <span className="px-3 py-1 rounded-xl bg-purple-50 text-purple-800 border border-purple-200 font-bold">
                    Custom Overrides: {userOverrides.length}
                  </span>
                </div>
              </div>

              {isLoadingUserOverrides ? (
                <div className="flex flex-col items-center justify-center py-20 gap-3">
                  <Loader2 className="animate-spin text-emerald-500 w-8 h-8" />
                  <span className="text-xs font-black uppercase tracking-widest text-slate-400">
                    Loading Staff Overrides...
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredModules.map((mod) => (
                    <div key={mod.module} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
                      <div>
                        <h3 className="text-sm font-black text-slate-900 uppercase tracking-tight">{mod.module}</h3>
                        <p className="text-[11px] text-slate-500 font-medium leading-relaxed">{mod.description}</p>
                      </div>

                      <div className="space-y-2 pt-2 border-t border-slate-100">
                        {mod.actions.map((act) => {
                          const overrideState = getUserOverrideState(act.key);
                          const isRoleGranted = isRoleChecked(selectedUser?.role || '', act.key);
                          const isEffective = isUserEffectiveAllowed(act.key);

                          return (
                            <div
                              key={act.key}
                              className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-all ${
                                isEffective
                                  ? 'bg-emerald-50/40 border-emerald-200 text-slate-900'
                                  : 'bg-slate-50/50 border-slate-200 text-slate-600'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <p className="text-xs font-bold leading-tight">{act.label}</p>
                                  {isEffective ? (
                                    <span className="px-1.5 py-0.2 rounded text-[8px] font-black uppercase bg-emerald-600 text-white">
                                      Allowed
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.2 rounded text-[8px] font-black uppercase bg-slate-200 text-slate-500">
                                      Denied
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 mt-1">
                                  <span className="text-[9px] font-mono text-slate-400">{act.key}</span>
                                  <span className="text-[9px] font-medium text-slate-400">•</span>
                                  <span className="text-[9px] text-slate-500">
                                    {isRoleGranted ? 'Granted by Role Baseline' : 'Not in Role Baseline'}
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0 pt-1 sm:pt-0">
                                {overrideState !== 'GRANTED' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setUserOverrideMutation.mutate({
                                        userId: selectedUserId,
                                        permissionKey: act.key,
                                        action: 'GRANT',
                                      })
                                    }
                                    className="px-2 py-1 rounded-lg text-[9px] font-black uppercase bg-emerald-100 hover:bg-emerald-200 text-emerald-900 border border-emerald-300 transition-colors cursor-pointer"
                                  >
                                    Grant
                                  </button>
                                )}
                                {overrideState !== 'REVOKED' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setUserOverrideMutation.mutate({
                                        userId: selectedUserId,
                                        permissionKey: act.key,
                                        action: 'REVOKE',
                                      })
                                    }
                                    className="px-2 py-1 rounded-lg text-[9px] font-black uppercase bg-rose-100 hover:bg-rose-200 text-rose-900 border border-rose-300 transition-colors cursor-pointer"
                                  >
                                    Revoke
                                  </button>
                                )}
                                {overrideState !== 'INHERITED' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setUserOverrideMutation.mutate({
                                        userId: selectedUserId,
                                        permissionKey: act.key,
                                        action: 'CLEAR',
                                      })
                                    }
                                    className="p-1 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
                                    title="Reset to role baseline"
                                  >
                                    <RotateCcw size={12} />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

    </div>
  );
}

export default RbacSettings;