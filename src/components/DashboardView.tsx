import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowUpRight, CreditCard, Plus, Search } from 'lucide-react';
import type { PlanDefinition } from '../../shared/plans';
import type { CampaignRecord, ClientRecord, UsagePeriodRecord } from '../types/adpilot';
import { Button, Input, Surface } from './ui';

interface DashboardViewProps {
  clients: ClientRecord[];
  campaigns: CampaignRecord[];
  loading: boolean;
  planLimits?: PlanDefinition;
  usagePeriod?: UsagePeriodRecord | null;
  onNewCampaign: () => void;
  onNewClient: () => void;
  onOpenCampaign: (campaignId: string) => void;
  onNavigateBilling?: () => void;
}

type StatusFilter = 'all' | 'draft' | 'ready' | 'published';

function formatStatusLabel(status: CampaignRecord['status']): {
  label: string;
  tone: string;
} {
  switch (status) {
    case 'published_all':
      return { label: 'Published (Meta & Google)', tone: 'text-emerald-700 dark:text-emerald-400' };
    case 'published_meta':
      return { label: 'Published (Meta)', tone: 'text-emerald-700 dark:text-emerald-400' };
    case 'published_google':
      return { label: 'Published (Google)', tone: 'text-emerald-700 dark:text-emerald-400' };
    case 'ready':
      return { label: 'Ready to Publish', tone: 'text-indigo-700 dark:text-indigo-400' };
    default:
      return { label: 'Draft', tone: 'text-amber-700 dark:text-amber-400' };
  }
}

export function DashboardView({
  clients,
  campaigns,
  loading,
  planLimits,
  usagePeriod,
  onNewCampaign,
  onNewClient,
  onOpenCampaign,
  onNavigateBilling,
}: DashboardViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const metrics = useMemo(() => {
    const draftCount = campaigns.filter(
      (c) => c.status === 'draft' || c.status === 'ready'
    ).length;
    const publishedCount = campaigns.filter((c) => c.status.startsWith('published_')).length;
    return {
      totalClients: clients.length,
      totalCampaigns: campaigns.length,
      draftCampaigns: draftCount,
      publishedCampaigns: publishedCount,
    };
  }, [clients, campaigns]);

  const quotaMetrics = useMemo(() => {
    if (!planLimits) return null;
    const totalAvailable =
      (usagePeriod?.campaignLimit ?? planLimits.campaignsPerMonth) + (usagePeriod?.bonusCredits ?? 0);
    const campaignsUsed = usagePeriod?.campaignsUsed ?? 0;
    const campaignsReserved = usagePeriod?.campaignsReserved ?? 0;
    const regenLimit = usagePeriod?.regenerationLimit ?? planLimits.regenerationsPerMonth;
    const regenUsed = usagePeriod?.regenerationsUsed ?? 0;
    const pct = totalAvailable > 0 ? Math.min(100, Math.round(((campaignsUsed + campaignsReserved) / totalAvailable) * 100)) : 0;
    return {
      planName: planLimits.name,
      totalAvailable,
      campaignsUsed,
      campaignsReserved,
      regenLimit,
      regenUsed,
      pct,
    };
  }, [planLimits, usagePeriod]);

  const filteredCampaigns = useMemo(() => {
    const q = search.trim().toLowerCase();
    return campaigns.filter((c) => {
      const matchesQuery =
        !q ||
        c.clientName.toLowerCase().includes(q) ||
        c.website.toLowerCase().includes(q) ||
        c.objective.toLowerCase().includes(q);
      if (!matchesQuery) return false;
      if (statusFilter === 'draft') return c.status === 'draft';
      if (statusFilter === 'ready') return c.status === 'ready';
      if (statusFilter === 'published') return c.status.startsWith('published_');
      return true;
    });
  }, [campaigns, search, statusFilter]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Campaign Operations
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Monitor client pipelines, review AI-generated campaign builds, and publish to ad
            accounts.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" onClick={onNewClient}>
            Add Client
          </Button>
          <Button variant="accent" onClick={onNewCampaign}>
            <Plus className="h-4 w-4" />
            New Campaign
          </Button>
        </div>
      </div>

      {/* KPI Strip: Single-elevation container with hairline dividers */}
      <Surface className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800">
        <div className="p-5 space-y-1">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Total Clients</p>
          <p className="font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
            {metrics.totalClients}
          </p>
        </div>
        <div className="p-5 space-y-1">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Total Campaigns</p>
          <p className="font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
            {metrics.totalCampaigns}
          </p>
        </div>
        <div className="p-5 space-y-1">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Draft &amp; Ready</p>
          <p className="font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
            {metrics.draftCampaigns}
          </p>
        </div>
        <div className="p-5 space-y-1">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Published Campaigns</p>
          <p className="font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {metrics.publishedCampaigns}
          </p>
        </div>
      </Surface>

      {/* Plan Quota Summary Strip */}
      {quotaMetrics && (
        <Surface className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-6">
            <div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Active Plan</p>
              <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {quotaMetrics.planName}
              </p>
            </div>
            <div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Monthly Campaigns</p>
              <p className="font-mono text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                {quotaMetrics.campaignsUsed} / {quotaMetrics.totalAvailable}
                {quotaMetrics.campaignsReserved > 0
                  ? ` (${quotaMetrics.campaignsReserved} in progress)`
                  : ''}
              </p>
            </div>
            <div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Section Regenerations</p>
              <p className="font-mono text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                {quotaMetrics.regenUsed} / {quotaMetrics.regenLimit}
              </p>
            </div>
            {quotaMetrics.pct >= 70 && (
              <div
                className={`flex items-center gap-1.5 text-xs font-medium ${
                  quotaMetrics.pct >= 100
                    ? 'text-red-600 dark:text-red-400'
                    : quotaMetrics.pct >= 85
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-zinc-700 dark:text-zinc-300'
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {quotaMetrics.pct >= 100
                    ? 'Monthly campaign allowance reached (100%)'
                    : `${quotaMetrics.pct}% of monthly campaign quota used`}
                </span>
              </div>
            )}
          </div>
          {onNavigateBilling && (
            <Button variant="outline" size="sm" onClick={onNavigateBilling}>
              <CreditCard className="h-3.5 w-3.5" />
              Billing &amp; Usage
            </Button>
          )}
        </Surface>
      )}

      {/* Recent Campaigns Table */}
      <Surface>
        <div className="p-4 border-b border-zinc-200 dark:border-zinc-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-md w-fit">
            {(
              [
                ['all', 'All'],
                ['ready', 'Ready'],
                ['draft', 'Drafts'],
                ['published', 'Published'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === key
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="h-3.5 w-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by client, domain, objective..."
              className="pl-8 h-8 text-xs"
            />
          </div>
        </div>

        {loading ? (
          <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {[1, 2, 3].map((row) => (
              <div key={row} className="h-12 px-4 flex items-center justify-between animate-pulse">
                <div className="h-3.5 w-48 bg-zinc-200 dark:bg-zinc-800 rounded" />
                <div className="h-3.5 w-24 bg-zinc-200 dark:bg-zinc-800 rounded" />
              </div>
            ))}
          </div>
        ) : filteredCampaigns.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              {campaigns.length === 0
                ? 'No campaigns built yet'
                : 'No campaigns match your current filter'}
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
              Enter a client website URL, campaign objective, and monthly budget to generate
              personas, structures, copy, and creative concepts in minutes.
            </p>
            {campaigns.length === 0 && (
              <div className="pt-2">
                <Button variant="accent" size="sm" onClick={onNewCampaign}>
                  Launch First Campaign
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  <th className="py-2.5 px-4">Client</th>
                  <th className="py-2.5 px-4">Objective</th>
                  <th className="py-2.5 px-4 text-right">Monthly Budget</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 text-sm">
                {filteredCampaigns.map((campaign) => {
                  const statusInfo = formatStatusLabel(campaign.status);
                  return (
                    <tr
                      key={campaign.id}
                      onClick={() => onOpenCampaign(campaign.id)}
                      className="hover:bg-zinc-50 dark:hover:bg-zinc-900/50 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <div className="font-medium text-zinc-900 dark:text-zinc-100">
                          {campaign.clientName}
                        </div>
                        <div className="text-xs text-zinc-500 dark:text-zinc-400 truncate max-w-[260px]">
                          {campaign.website}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-zinc-700 dark:text-zinc-300">
                        {campaign.objective}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                        {campaign.currency
                          ? `${campaign.budget.toLocaleString()} ${campaign.currency}`
                          : campaign.budget.toLocaleString()}
                      </td>
                      <td className={`py-3 px-4 text-xs font-medium ${statusInfo.tone}`}>
                        {statusInfo.label}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenCampaign(campaign.id);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap cursor-pointer"
                        >
                          Review
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Surface>
    </div>
  );
}
