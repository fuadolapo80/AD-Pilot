import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Globe, Search, X } from 'lucide-react';
import {
  ISO_COUNTRIES,
  resolveCountry,
  type IsoCountry,
} from '../../shared/plans';
import { cn } from '../lib/cn';

interface CountrySelectProps {
  value: string;
  onChange: (countryName: string) => void;
  disabled?: boolean;
  placeholder?: string;
  error?: string | null;
  id?: string;
}

export function CountrySelect({
  value,
  onChange,
  disabled,
  placeholder = 'Select operating country...',
  error,
  id,
}: CountrySelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  const selected = useMemo(() => (value ? resolveCountry(value) : null), [value]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return ISO_COUNTRIES;
    return ISO_COUNTRIES.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q)
    );
  }, [search]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'flex h-9 w-full items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-sm text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 disabled:opacity-50 cursor-pointer',
          error
            ? 'border-red-400 dark:border-red-700 bg-white dark:bg-[#0E1117]'
            : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#0E1117]'
        )}
      >
        <span
          className={cn(
            'truncate',
            selected || value
              ? 'text-zinc-900 dark:text-zinc-100'
              : 'text-zinc-400 dark:text-zinc-500'
          )}
        >
          {selected
            ? `${selected.name} (${selected.code})`
            : value
              ? `${value} (Unrecognized)`
              : placeholder}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-zinc-400" />
      </button>

      {open && !disabled && (
        <div className="absolute z-40 mt-1 w-full min-w-[240px] rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#11141B] shadow-lg">
          <div className="p-2 border-b border-zinc-200 dark:border-zinc-800 flex items-center gap-2">
            <Search className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search country name or ISO code..."
              autoFocus
              className="w-full bg-transparent text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <div className="max-h-60 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/60">
            {filtered.length === 0 ? (
              <div className="p-3 text-xs text-zinc-500 dark:text-zinc-400">
                No matching ISO 3166-1 country found.
              </div>
            ) : (
              filtered.map((country) => {
                const isSelected = selected?.code === country.code;
                return (
                  <button
                    key={country.code}
                    type="button"
                    onClick={() => {
                      onChange(country.name);
                      setOpen(false);
                      setSearch('');
                    }}
                    className={cn(
                      'w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-zinc-50 dark:hover:bg-zinc-900 transition-colors cursor-pointer',
                      isSelected && 'bg-indigo-50/70 dark:bg-indigo-950/30 font-medium text-indigo-700 dark:text-indigo-300'
                    )}
                  >
                    <span className="truncate">{country.name}</span>
                    <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
                      {country.code}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{error}</p>
      )}
    </div>
  );
}

interface CountryMultiSelectProps {
  selectedCodes: string[];
  onChange: (codes: string[]) => void;
  disabled?: boolean;
  placeholder?: string;
  maxCountries?: number;
  error?: string | null;
}

export function CountryMultiSelect({
  selectedCodes,
  onChange,
  disabled,
  placeholder = 'Search and add countries (e.g., Nigeria, Ghana, United Kingdom)...',
  maxCountries = 25,
  error,
}: CountryMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [manualInputError, setManualInputError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedCountries = useMemo(() => {
    const out: IsoCountry[] = [];
    for (const raw of selectedCodes) {
      const resolved = resolveCountry(raw);
      if (resolved && !out.some((x) => x.code === resolved.code)) {
        out.push(resolved);
      }
    }
    return out;
  }, [selectedCodes]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = !q
      ? ISO_COUNTRIES
      : ISO_COUNTRIES.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.code.toLowerCase().includes(q)
        );
    return list;
  }, [search]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const addCountry = (country: IsoCountry) => {
    setManualInputError(null);
    if (selectedCodes.includes(country.code)) return;
    if (selectedCodes.length >= maxCountries) {
      setManualInputError(`Maximum of ${maxCountries} target countries supported per campaign.`);
      return;
    }
    onChange([...selectedCodes, country.code]);
  };

  const removeCode = (code: string) => {
    setManualInputError(null);
    onChange(selectedCodes.filter((c) => c.toUpperCase() !== code.toUpperCase()));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && search.trim()) {
      e.preventDefault();
      const resolved = resolveCountry(search.trim());
      if (resolved) {
        addCountry(resolved);
        setSearch('');
      } else {
        setManualInputError(
          `Could not resolve "${search.trim()}" to a valid ISO 3166-1 country.`
        );
      }
    }
  };

  const activeError = error || manualInputError;

  return (
    <div ref={containerRef} className="space-y-2 relative">
      {selectedCountries.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedCountries.map((c) => (
            <span
              key={c.code}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2 py-1 text-xs text-zinc-800 dark:text-zinc-200"
            >
              <span>{c.name}</span>
              <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                {c.code}
              </span>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => removeCode(c.code)}
                  aria-label={`Remove ${c.name}`}
                  className="text-zinc-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      <div
        className={cn(
          'flex items-center gap-2 h-9 w-full rounded-md border px-3 py-1.5 bg-white dark:bg-[#0E1117] focus-within:ring-2 focus-within:ring-indigo-500/60',
          activeError
            ? 'border-red-400 dark:border-red-700'
            : 'border-zinc-200 dark:border-zinc-800'
        )}
      >
        <Globe className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
        <input
          type="text"
          value={search}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setSearch(e.target.value);
            setManualInputError(null);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="w-full bg-transparent text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none disabled:opacity-50"
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((prev) => !prev)}
          aria-label="Toggle country list"
          className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </div>

      {open && !disabled && (
        <div className="absolute z-40 mt-1 w-full rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#11141B] shadow-lg">
          <div className="max-h-56 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/60">
            {filtered.length === 0 ? (
              <div className="p-3 text-xs text-zinc-500 dark:text-zinc-400">
                No matching ISO 3166-1 country found for &ldquo;{search}&rdquo;.
              </div>
            ) : (
              filtered.map((country) => {
                const isSelected = selectedCodes.includes(country.code);
                return (
                  <button
                    key={country.code}
                    type="button"
                    onClick={() => {
                      if (isSelected) {
                        removeCode(country.code);
                      } else {
                        addCountry(country);
                        setSearch('');
                      }
                    }}
                    className={cn(
                      'w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-zinc-50 dark:hover:bg-zinc-900 transition-colors cursor-pointer',
                      isSelected && 'bg-indigo-50/70 dark:bg-indigo-950/30 font-medium text-indigo-700 dark:text-indigo-300'
                    )}
                  >
                    <span className="truncate">
                      {country.name} {isSelected ? '(Selected)' : ''}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
                      {country.code}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {activeError && (
        <p className="text-[11px] text-red-600 dark:text-red-400">{activeError}</p>
      )}
    </div>
  );
}
