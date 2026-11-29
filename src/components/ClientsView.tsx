import React, { useState } from 'react';
import { ExternalLink, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { resolveCountry, type PlanDefinition } from '../../shared/plans';
import { createClientRecord, deleteClientRecord } from '../lib/firestoreService';
import type { ClientRecord } from '../types/adpilot';
import { CountrySelect } from './CountrySelector';
import { Button, Input, Surface } from './ui';

interface ClientsViewProps {
  userId: string;
  planLimits: PlanDefinition;
  clients: ClientRecord[];
  onStartCampaignForClient: (clientId: string) => void;
  onNavigateBilling: () => void;
}

export function ClientsView({
  userId,
  planLimits,
  clients,
  onStartCampaignForClient,
  onNavigateBilling,
}: ClientsViewProps) {
  const [businessName, setBusinessName] = useState('');
  const [website, setWebsite] = useState('');
  const [industry, setIndustry] = useState('');
  const [country, setCountry] = useState('');
  const [countryError, setCountryError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const atClientLimit = clients.length >= planLimits.maxClients;

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (atClientLimit) {
      toast.error(
        `Client limit reached (${clients.length}/${planLimits.maxClients} on ${planLimits.name}). Upgrade your plan to add more clients.`
      );
      onNavigateBilling();
      return;
    }

    if (!businessName.trim() || !website.trim() || !industry.trim()) {
      toast.error('Please fill in business name, website URL, and industry.');
      return;
    }

    const resolvedCountry = resolveCountry(country);
    if (!resolvedCountry) {
      const msg = country.trim()
        ? `Could not resolve "${country}" to a valid ISO 3166-1 country.`
        : 'Select the business operating country.';
      setCountryError(msg);
      toast.error(msg);
      return;
    }
    setCountryError(null);

    const normalizedSite =
      website.startsWith('http://') || website.startsWith('https://')
        ? website.trim()
        : `https://${website.trim()}`;

    setSaving(true);
    try {
      await createClientRecord({
        userId,
        businessName: businessName.trim(),
        website: normalizedSite,
        industry: industry.trim(),
        country: resolvedCountry.name,
      });
      setBusinessName('');
      setWebsite('');
      setIndustry('');
      setCountry('');
      toast.success('Client workspace created.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create client.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (client: ClientRecord) => {
    try {
      await deleteClientRecord(client.id);
      toast.success(`Removed ${client.businessName}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete client.');
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Clients
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Add client brands to analyze their websites and build dedicated Meta &amp; Google Ads
            campaigns.
          </p>
        </div>
        <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400 shrink-0">
          Clients ({planLimits.name}): {clients.length}/{planLimits.maxClients}
        </div>
      </div>

      <Surface className="p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Create New Client
          </h2>
          {atClientLimit && (
            <Button size="sm" variant="outline" onClick={onNavigateBilling}>
              Upgrade Plan Limit
            </Button>
          )}
        </div>
        <form onSubmit={handleCreateClient} className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Business Name
            </label>
            <Input
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="Acme Dental Studio"
              disabled={atClientLimit}
              required
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Website URL
            </label>
            <Input
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="https://acmedental.com"
              disabled={atClientLimit}
              required
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Industry
            </label>
            <Input
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              placeholder="Healthcare / SaaS / E-commerce"
              disabled={atClientLimit}
              required
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Operating Country
            </label>
            <CountrySelect
              value={country}
              onChange={(nextCountry) => {
                setCountry(nextCountry);
                setCountryError(null);
              }}
              disabled={atClientLimit}
              error={countryError}
            />
          </div>
          <div className="md:col-span-4 flex justify-end pt-1">
            <Button type="submit" variant="accent" disabled={saving || atClientLimit}>
              <Plus className="h-4 w-4" />
              {saving ? 'Saving...' : 'Create Client'}
            </Button>
          </div>
        </form>
      </Surface>

      <Surface>
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Client Directory
          </h2>
          <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
            {clients.length} total
          </span>
        </div>

        {clients.length === 0 ? (
          <div className="p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
            No clients added yet. Create your first client above to start generating campaigns.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  <th className="py-2.5 px-4">Business</th>
                  <th className="py-2.5 px-4">Website</th>
                  <th className="py-2.5 px-4">Industry</th>
                  <th className="py-2.5 px-4">Country</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 text-sm">
                {clients.map((client) => {
                  const resolved = resolveCountry(client.country);
                  return (
                    <tr
                      key={client.id}
                      className="hover:bg-zinc-50 dark:hover:bg-zinc-900/50 transition-colors"
                    >
                      <td className="py-3 px-4 font-medium text-zinc-900 dark:text-zinc-100">
                        {client.businessName}
                      </td>
                      <td className="py-3 px-4">
                        <a
                          href={client.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-zinc-600 dark:text-zinc-400 hover:text-indigo-600 dark:hover:text-indigo-400"
                        >
                          <span className="truncate max-w-[220px]">{client.website}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      </td>
                      <td className="py-3 px-4 text-zinc-700 dark:text-zinc-300">
                        {client.industry}
                      </td>
                      <td className="py-3 px-4 text-zinc-700 dark:text-zinc-300">
                        {resolved ? `${resolved.name} (${resolved.code})` : client.country}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => onStartCampaignForClient(client.id)}
                          >
                            Build Campaign
                          </Button>
                          <button
                            type="button"
                            onClick={() => handleDelete(client)}
                            aria-label={`Delete ${client.businessName}`}
                            className="p-1.5 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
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
