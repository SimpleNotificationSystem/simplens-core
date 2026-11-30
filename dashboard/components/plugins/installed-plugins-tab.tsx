"use client";

import { useMemo, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { pluginService, providerService } from "@/lib/api-client";
import type { InstalledPlugin, PluginCatalogItem, InstallPluginPayload, NpmAuthStatus, VersionChangeResponse } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Download, Package, RefreshCw, Trash2, ArrowUpDown, Loader2, ExternalLink, Info, Search, Lock, ShieldCheck, Eye, EyeOff, Check, Tag } from "lucide-react";
import { toast } from "sonner";
import { toCamelCase, truncateLongDescriptions } from "@/lib/utils";

export function InstalledPluginsTab() {
  const { mutate: globalMutate } = useSWRConfig();
  const { data, error, isLoading, mutate } = useSWR<{ plugins: InstalledPlugin[] }>(
    "/api/plugins/installed",
    () => pluginService.listInstalled()
  );

  const [installModalOpen, setInstallModalOpen] = useState(false);
  const [catalogTab, setCatalogTab] = useState<"official" | "community" | "custom">("official");
  const [catalogSearch, setCatalogSearch] = useState("");
  const [selectedVersions, setSelectedVersions] = useState<Record<string, string>>({});
  const [installingPkgs, setInstallingPkgs] = useState<Set<string>>(new Set());

  // Custom Package Form State
  const [customPkg, setCustomPkg] = useState("");
  const [customVersion, setCustomVersion] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [npmToken, setNpmToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [enterpriseRegistryUrl, setEnterpriseRegistryUrl] = useState("");
  const [saveToken, setSaveToken] = useState(true);
  const [overrideToken, setOverrideToken] = useState(false);
  const [isInstallingCustom, setIsInstallingCustom] = useState(false);

  const { data: npmAuth, mutate: mutateNpmAuth } = useSWR<NpmAuthStatus>(
    installModalOpen ? "/api/plugins/npm-auth" : null,
    () => pluginService.getNpmAuth()
  );

  const detectedScope = useMemo(() => {
    const match = customPkg.trim().match(/^(@[a-zA-Z0-9~_.-]+)\//);
    return match ? match[1].toLowerCase() : undefined;
  }, [customPkg]);

  const matchedAuth = useMemo(() => {
    if (!npmAuth?.is_configured) return null;
    const regList = npmAuth.registries || [];

    // 1. Check scope match
    if (detectedScope) {
      const scopeMatch = regList.find(
        (r) => r.scope?.toLowerCase() === detectedScope
      );
      if (scopeMatch) return scopeMatch;
    }

    // 2. Check registry URL match if entered
    const regUrl = enterpriseRegistryUrl.trim();
    if (regUrl) {
      try {
        const inputUrl = regUrl.startsWith("http") ? regUrl : `https://${regUrl}`;
        const inputHost = new URL(inputUrl).host.toLowerCase();
        const urlMatch = regList.find((r) => {
          try {
            return new URL(r.registry_url).host.toLowerCase() === inputHost;
          } catch {
            return false;
          }
        });
        if (urlMatch) return urlMatch;
      } catch {
        // invalid URL
      }
    }

    // 3. Check default npmjs match if no custom scope and no custom url
    if (!detectedScope && !regUrl) {
      const defaultMatch = regList.find(
        (r) => !r.scope && r.registry_url.includes("registry.npmjs.org")
      );
      if (defaultMatch) return defaultMatch;
    }

    // 4. Fallback if single global/legacy token exists and neither custom scope nor custom url
    if (!detectedScope && !regUrl && npmAuth.masked_token) {
      return regList[0] || {
        id: "default",
        registry_url: npmAuth.default_registry || "https://registry.npmjs.org/",
        masked_token: npmAuth.masked_token,
        updated_at: "",
      };
    }

    return null;
  }, [npmAuth, detectedScope, enterpriseRegistryUrl]);

  const { data: officialCatalog = [], isLoading: officialLoading, error: officialError } = useSWR<PluginCatalogItem[]>(
    installModalOpen && catalogTab === "official" ? "plugin-catalog-official" : null,
    () => pluginService.listCatalog("official")
  );
  const { data: communityCatalog = [], isLoading: communityLoading, error: communityError } = useSWR<PluginCatalogItem[]>(
    installModalOpen && catalogTab === "community" ? "plugin-catalog-community" : null,
    () => pluginService.listCatalog("community")
  );

  const [versionModalOpen, setVersionModalOpen] = useState(false);
  const [selectedPlugin, setSelectedPlugin] = useState<InstalledPlugin | null>(null);
  const [targetVersion, setTargetVersion] = useState("");
  const [updatingVersion, setUpdatingVersion] = useState(false);

  // Reconfiguration modal state (opened after a version change when providers need new credentials)
  const [reconfData, setReconfData] = useState<VersionChangeResponse["providers_needing_reconfiguration"] | null>(null);
  const [reconfStep, setReconfStep] = useState(0);
  const [reconfCredentials, setReconfCredentials] = useState<Record<string, string>>({});
  const [savingReconf, setSavingReconf] = useState(false);
  const [reconfModalOpen, setReconfModalOpen] = useState(false);

  const [uninstallDialogOpen, setUninstallDialogOpen] = useState(false);
  const [pluginToUninstall, setPluginToUninstall] = useState<string | null>(null);
  const [uninstalling, setUninstalling] = useState(false);
  const [detailsPlugin, setDetailsPlugin] = useState<InstalledPlugin | null>(null);

  const handleInstall = async (plugin: PluginCatalogItem) => {
    const version = selectedVersions[plugin.package] || "latest";
    setInstallingPkgs((prev) => new Set(prev).add(plugin.package));
    try {
      await pluginService.install(plugin.package, version === "latest" ? undefined : version);
      toast.success(`Plugin '${plugin.name}' installed successfully`);
      mutate();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to install plugin";
      toast.error(message);
    } finally {
      setInstallingPkgs((prev) => {
        const next = new Set(prev);
        next.delete(plugin.package);
        return next;
      });
    }
  };

  const handleInstallCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const pkgName = customPkg.trim();
    if (!pkgName) {
      toast.error("Please enter a package name");
      return;
    }

    const payload: InstallPluginPayload = {
      package: pkgName,
      version: customVersion.trim() || undefined,
    };

    if (isPrivate) {
      const hasConfiguredAuth = matchedAuth && !overrideToken;
      const token = hasConfiguredAuth ? undefined : npmToken.trim();
      if (!hasConfiguredAuth && !token) {
        toast.error("Please enter an npm authentication token for this private package");
        return;
      }
      if (token || enterpriseRegistryUrl.trim() || detectedScope) {
        payload.auth = {
          token: token || undefined,
          registry_url: enterpriseRegistryUrl.trim() || undefined,
          scope: detectedScope,
          save_token: saveToken,
        };
      }
    }

    setIsInstallingCustom(true);
    setInstallingPkgs((prev) => new Set(prev).add(pkgName));
    try {
      await pluginService.install(payload);
      toast.success(`Plugin '${pkgName}' installed successfully!`);
      mutate();
      if (payload.auth?.token && saveToken) {
        mutateNpmAuth();
      }
      setCustomPkg("");
      setCustomVersion("");
      setNpmToken("");
      setEnterpriseRegistryUrl("");
      setOverrideToken(false);
      setIsPrivate(false);
      setInstallModalOpen(false);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to install custom plugin";
      toast.error(message);
    } finally {
      setIsInstallingCustom(false);
      setInstallingPkgs((prev) => {
        const next = new Set(prev);
        next.delete(pkgName);
        return next;
      });
    }
  };

  const catalog = catalogTab === "official" ? officialCatalog : communityCatalog;
  const filteredCatalog = useMemo(() => {
    const query = catalogSearch.trim().toLowerCase();
    if (!query) return catalog;
    return catalog.filter((plugin) =>
      [plugin.name, plugin.package, plugin.description].some((value) =>
        value.toLowerCase().includes(query)
      )
    );
  }, [catalog, catalogSearch]);

  const handleChangeVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlugin || !targetVersion.trim()) return;

    setUpdatingVersion(true);
    try {
      const result = await pluginService.changeVersion(selectedPlugin.name, targetVersion.trim());
      const reloadedCount = result.reloaded_providers.length;
      const failedReloadCount = result.failed_reload_providers?.length ?? 0;
      const needsReconfCount = result.providers_needing_reconfiguration.length;

      if (reloadedCount > 0 || needsReconfCount > 0) {
        toast.success(
          `Plugin updated. ${reloadedCount} provider(s) auto-reloaded.${needsReconfCount > 0 ? ` ${needsReconfCount} provider(s) need reconfiguration.` : ""}`
        );
      } else if (failedReloadCount === 0) {
        toast.success(`Plugin '${selectedPlugin.name}' updated to ${targetVersion.trim()}`);
      }

      if (failedReloadCount > 0) {
        toast.warning(
          `${failedReloadCount} provider(s) failed to reload and may still use the previous in-memory instance: ${result.failed_reload_providers.join(", ")}`
        );
      }

      setVersionModalOpen(false);
      setSelectedPlugin(null);
      setTargetVersion("");
      mutate();
      globalMutate("/api/providers");

      if (needsReconfCount > 0) {
        setReconfData(result.providers_needing_reconfiguration);
        setReconfStep(0);
        setReconfCredentials({});
        setReconfModalOpen(true);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to change plugin version";
      toast.error(message);
    } finally {
      setUpdatingVersion(false);
    }
  };

  const handleSaveReconfStep = async () => {
    if (!reconfData) return;
    const current = reconfData[reconfStep];
    setSavingReconf(true);
    try {
      const existing = await providerService.get(current.id, true);
      const mergedCredentials = {
        ...(existing.provider.decrypted_credentials || {}),
        ...reconfCredentials,
      };
      await providerService.update(current.id, { credentials: mergedCredentials });
      toast.success(`Provider '${current.id}' reconfigured.`);
      globalMutate("/api/providers");
      if (reconfStep < reconfData.length - 1) {
        setReconfStep(reconfStep + 1);
        setReconfCredentials({});
      } else {
        setReconfModalOpen(false);
        setReconfData(null);
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to update provider");
    } finally {
      setSavingReconf(false);
    }
  };

  const handleUninstall = async () => {
    if (!pluginToUninstall) return;

    setUninstalling(true);
    try {
      await pluginService.uninstall(pluginToUninstall);
      toast.success(`Plugin '${pluginToUninstall}' uninstalled successfully`);
      setUninstallDialogOpen(false);
      setPluginToUninstall(null);
      mutate();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to uninstall plugin";
      toast.error(message);
    } finally {
      setUninstalling(false);
    }
  };

  const plugins = useMemo(() => data?.plugins || [], [data?.plugins]);
  const installedPackages = useMemo(
    () => new Set(plugins.map((plugin) => plugin.name)),
    [plugins]
  );

  return (
    <div className="space-y-6">
      {/* Action Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Installed Plugin Packages</h2>
          <p className="text-sm text-muted-foreground">
            Manage npm provider packages installed into SimpleNS.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => mutate()}
            disabled={isLoading}
            className="gap-2"
          >
            <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setInstallModalOpen(true)} className="gap-2">
            <Download className="h-4 w-4" />
            Install Plugin
          </Button>
        </div>
      </div>

      {/* Plugins Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="rounded-2xl border border-slate-200/80 dark:border-slate-800">
              <CardContent className="p-6 space-y-4">
                <Skeleton className="h-6 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-10 w-full" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : error ? (
        <Card className="border-destructive/30">
          <CardContent className="p-6 text-center text-destructive">
            Failed to load installed plugins.
          </CardContent>
        </Card>
      ) : plugins.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center space-y-4">
            <Package className="h-12 w-12 mx-auto text-muted-foreground opacity-50" />
            <div className="space-y-1">
              <h3 className="font-semibold text-lg">No plugins installed</h3>
              <p className="text-sm text-muted-foreground">
                Install provider packages such as @simplens/nodemailer-gmail or @simplens/mock.
              </p>
            </div>
            <Button onClick={() => setInstallModalOpen(true)} className="gap-2">
              <Download className="h-4 w-4" />
              Install First Plugin
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 items-stretch">
          {plugins.map((plugin) => (
            <Card
              key={plugin.name}
              className="rounded-2xl bg-card shadow-xs overflow-hidden h-full flex flex-col justify-between"
            >
              <CardContent className="p-6 flex flex-col h-full justify-between">
                <div>
                  {/* Header: Title, Subtitle, and Version Tag */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <h3 className="font-semibold text-base truncate">
                        {plugin.name}
                      </h3>
                      <p className="text-sm font-normal text-muted-foreground">
                        {plugin.manifest?.displayName || plugin.name}
                      </p>
                    </div>
                    <div className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                      <Tag className="h-3.5 w-3.5" />
                      <span>v{plugin.version}</span>
                    </div>
                  </div>

                  {/* Badges: Channel & Status */}
                  <div className="mt-4 flex items-center gap-2.5 flex-wrap">
                    <span className="inline-flex items-center rounded-full px-3.5 py-1 text-xs font-medium bg-[#2b72ed] text-white">
                      Channel: {plugin.manifest?.channel || "generic"}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-medium bg-green-700 text-white">
                      <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                      {plugin.status === "installed" ? "Installed" : plugin.status}
                    </span>
                  </div>

                  {/* Description */}
                  <p className="mt-4 text-sm text-foreground/90 dark:text-slate-300 leading-relaxed font-normal line-clamp-2">
                    {truncateLongDescriptions(plugin.manifest?.description || "No description provided.", 150)}
                  </p>
                </div>

                {/* Footer Section */}
                <div className="mt-6 pt-5 border-t flex items-center justify-between gap-3">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground/80 dark:text-slate-300 hover:text-foreground dark:hover:text-white transition-colors cursor-pointer group"
                    onClick={() => setDetailsPlugin(plugin)}
                  >
                    <Info className="h-4 w-4 text-muted-foreground group-hover:text-foreground dark:group-hover:text-white" />
                    <span>View details</span>
                  </button>

                  <div className="flex items-center gap-2.5">
                    <Button
                      variant="outline"
                      size="sm"
                      className="px-3.5 py-2 h-9 text-xs font-medium gap-1.5 bg-background text-foreground shadow-xs"
                      onClick={() => {
                        setSelectedPlugin(plugin);
                        setTargetVersion(plugin.version);
                        setVersionModalOpen(true);
                      }}
                    >
                      <ArrowUpDown className="h-3.5 w-3.5" />
                      Change Version
                    </Button>
                    <Button
                      variant="destructive"
                      size="icon"
                      className="h-9 w-9 shadow-xs shrink-0"
                      onClick={() => {
                        setPluginToUninstall(plugin.name);
                        setUninstallDialogOpen(true);
                      }}
                    >
                      <Trash2 className="h-4 w-4 text-white" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={detailsPlugin !== null} onOpenChange={(open) => !open && setDetailsPlugin(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{detailsPlugin?.manifest?.displayName || detailsPlugin?.name}</DialogTitle>
            <DialogDescription>{detailsPlugin?.name}</DialogDescription>
          </DialogHeader>
          {detailsPlugin && (
            <div className="space-y-4 py-2 text-sm">
              <p className="text-muted-foreground">
                {detailsPlugin.manifest?.description || "No description provided."}
              </p>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-muted-foreground">Version</div>
                  <div className="font-mono">{detailsPlugin.version}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">Channel</div>
                  <div>{toCamelCase(detailsPlugin.manifest?.channel || "generic")}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">Author</div>
                  <div>{detailsPlugin.manifest?.author || "Not specified"}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">Status</div>
                  <div>{toCamelCase(detailsPlugin.status)}</div>
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Required credentials</div>
                <div className="mt-1 text-sm">
                  {detailsPlugin.manifest?.requiredCredentials?.join(", ") || "None"}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Optional configuration</div>
                <div className="mt-1 text-sm">
                  {detailsPlugin.manifest?.optionalConfig?.join(", ") || "None"}
                </div>
              </div>
              {detailsPlugin.manifest?.homepage && (
                <a
                  href={detailsPlugin.manifest.homepage}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm text-blue-500 underline"
                >
                  Plugin homepage
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Install Plugin Dialog */}
      <Dialog open={installModalOpen} onOpenChange={setInstallModalOpen}>
        <DialogContent className="flex max-h-[min(720px,calc(100vh-2rem))] max-w-3xl flex-col overflow-hidden">
            <DialogHeader>
              <DialogTitle>Install Plugin Package</DialogTitle>
              <DialogDescription>
                Browse official and community provider packages or install custom plugins from npmjs.
              </DialogDescription>
            </DialogHeader>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto py-4 pr-1">
              <Tabs value={catalogTab} onValueChange={(value) => setCatalogTab(value as "official" | "community" | "custom")}>
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger value="official">Official</TabsTrigger>
                  <TabsTrigger value="community">Community</TabsTrigger>
                  <TabsTrigger value="custom">Custom Package</TabsTrigger>
                </TabsList>

                {catalogTab !== "custom" && (
                  <div className="relative mt-3">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      aria-label="Search plugins"
                      placeholder="Search by name, package, or description"
                      className="pl-9"
                      value={catalogSearch}
                      onChange={(event) => setCatalogSearch(event.target.value)}
                    />
                  </div>
                )}

                <TabsContent value="official" className="mt-3">
                  {officialLoading ? (
                    <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" /> Loading plugins...
                    </div>
                  ) : officialError ? (
                    <div className="py-10 text-center text-sm text-destructive">
                      Failed to load official plugins.
                    </div>
                  ) : filteredCatalog.length === 0 ? (
                    <div className="py-10 text-center text-sm text-muted-foreground">
                      No plugins match your search.
                    </div>
                  ) : (
                    <div className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
                      {filteredCatalog.map((plugin) => {
                        const versions = plugin.versions?.length ? plugin.versions : ["latest"];
                        const selectedVersion = selectedVersions[plugin.package] || versions[0];
                        const isInstalled = installedPackages.has(plugin.package);
                        const isInstalling = installingPkgs.has(plugin.package);
                        return (
                          <div key={plugin.package} className="flex items-center gap-4 rounded-lg border bg-card p-3">
                            <div className="min-w-0 flex-1">
                              <div className="font-medium">{plugin.name}</div>
                              <div className="truncate font-mono text-xs text-muted-foreground">{plugin.package}</div>
                              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{plugin.description}</p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <Select
                                value={selectedVersion}
                                onValueChange={(value) => setSelectedVersions({ ...selectedVersions, [plugin.package]: value })}
                              >
                                <SelectTrigger className="w-28" aria-label={`Version for ${plugin.name}`}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {versions.map((version) => (
                                    <SelectItem key={version} value={version}>{version}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {isInstalled ? (
                                <Button type="button" size="sm" variant="secondary" disabled className="gap-1">
                                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                                  Installed
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => void handleInstall(plugin)}
                                  disabled={isInstalling}
                                >
                                  {isInstalling ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Download className="h-4 w-4" />
                                  )}
                                  Install
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="community" className="mt-3">
                  {communityLoading ? (
                    <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" /> Loading plugins...
                    </div>
                  ) : communityError ? (
                    <div className="py-10 text-center text-sm text-destructive">
                      Failed to load community plugins.
                    </div>
                  ) : filteredCatalog.length === 0 ? (
                    <div className="py-10 text-center text-sm text-muted-foreground">
                      {communityCatalog.length === 0
                        ? "No community plugins are available yet."
                        : "No plugins match your search."}
                    </div>
                  ) : (
                    <div className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
                      {filteredCatalog.map((plugin) => {
                        const versions = plugin.versions?.length ? plugin.versions : ["latest"];
                        const selectedVersion = selectedVersions[plugin.package] || versions[0];
                        const isInstalled = installedPackages.has(plugin.package);
                        const isInstalling = installingPkgs.has(plugin.package);
                        return (
                          <div key={plugin.package} className="flex items-center gap-4 rounded-lg border bg-card p-3">
                            <div className="min-w-0 flex-1">
                              <div className="font-medium">{plugin.name}</div>
                              <div className="truncate font-mono text-xs text-muted-foreground">{plugin.package}</div>
                              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{plugin.description}</p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <Select
                                value={selectedVersion}
                                onValueChange={(value) => setSelectedVersions({ ...selectedVersions, [plugin.package]: value })}
                              >
                                <SelectTrigger className="w-28" aria-label={`Version for ${plugin.name}`}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {versions.map((version) => (
                                    <SelectItem key={version} value={version}>{version}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {isInstalled ? (
                                <Button type="button" size="sm" variant="secondary" disabled className="gap-1">
                                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                                  Installed
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => void handleInstall(plugin)}
                                  disabled={isInstalling}
                                >
                                  {isInstalling ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Download className="h-4 w-4" />
                                  )}
                                  Install
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="custom" className="mt-3 space-y-4">
                  <form onSubmit={handleInstallCustom} className="space-y-4">
                    <div className="rounded-lg border bg-muted/40 p-4 space-y-1.5">
                      <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                        <Package className="h-4 w-4 text-primary" />
                        <span>Install from npmjs or Enterprise Registry</span>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        Install any custom plugin implementing the SimpleNS Provider interface. For scoped packages (e.g. <code>@myenterprise/provider</code>), the scope is automatically detected.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="md:col-span-2 space-y-1.5">
                        <Label htmlFor="custom-pkg-name" className="text-xs font-semibold">
                          Package Name <span className="text-destructive">*</span>
                        </Label>
                        <Input
                          id="custom-pkg-name"
                          placeholder="e.g. @myenterprise/custom-provider or custom-mailer"
                          value={customPkg}
                          onChange={(e) => setCustomPkg(e.target.value)}
                          required
                          disabled={isInstallingCustom}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="custom-pkg-version" className="text-xs font-semibold">
                          Version (Optional)
                        </Label>
                        <Input
                          id="custom-pkg-version"
                          placeholder="latest (or 1.2.0)"
                          value={customVersion}
                          onChange={(e) => setCustomVersion(e.target.value)}
                          disabled={isInstallingCustom}
                        />
                      </div>
                    </div>

                    {/* Private / Enterprise npm Package Toggle */}
                    <div className="rounded-lg border p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <div className="text-xs font-semibold flex items-center gap-1.5">
                            <Lock className="h-3.5 w-3.5 text-muted-foreground" />
                            Private / Enterprise Package
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            Enable if this package requires an npm authentication token to download.
                          </p>
                        </div>
                        <Switch
                          checked={isPrivate}
                          onCheckedChange={setIsPrivate}
                          aria-label="Toggle private package"
                          disabled={isInstallingCustom}
                        />
                      </div>

                      {isPrivate && (
                        <div className="pt-3 border-t space-y-3">
                          {matchedAuth && !overrideToken ? (
                            <div className="flex items-center justify-between rounded-md bg-emerald-500/10 border border-emerald-500/20 px-3.5 py-2.5 text-xs">
                              <div className="flex items-center gap-2.5">
                                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                <div className="space-y-0.5">
                                  <div className="font-medium text-foreground">
                                    Configured: Using saved credentials for {matchedAuth.scope || matchedAuth.registry_url}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground font-mono">
                                    Active Token: <span className="font-semibold">{matchedAuth.masked_token}</span>
                                  </div>
                                </div>
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs"
                                onClick={() => setOverrideToken(true)}
                              >
                                Change Token
                              </Button>
                            </div>
                          ) : (
                            <div className="space-y-3">
                              {overrideToken && (
                                <div className="flex items-center justify-between text-xs pb-1">
                                  <span className="text-muted-foreground">
                                    Updating credentials for <strong>{detectedScope || "this registry"}</strong>
                                  </span>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-6 text-[11px] text-muted-foreground hover:text-foreground"
                                    onClick={() => {
                                      setOverrideToken(false);
                                      setNpmToken("");
                                    }}
                                  >
                                    Cancel and use saved token
                                  </Button>
                                </div>
                              )}

                              <div className="space-y-1.5">
                                <div className="flex items-center gap-1.5">
                                  <Label htmlFor="custom-npm-token" className="text-xs font-semibold">
                                    npm Access Token <span className="text-destructive">*</span>
                                  </Label>
                                  <Popover>
                                    <PopoverTrigger asChild>
                                      <button
                                        type="button"
                                        className="text-muted-foreground hover:text-foreground inline-flex items-center cursor-pointer"
                                        aria-label="npm token requirements info"
                                      >
                                        <Info className="h-3.5 w-3.5" />
                                      </button>
                                    </PopoverTrigger>
                                    <PopoverContent className="w-80 p-3.5 text-xs space-y-2.5" side="top">
                                      <div className="font-semibold text-foreground flex items-center gap-1.5">
                                        <Info className="h-4 w-4 text-primary" />
                                        <span>Token Requirements & Compatibility</span>
                                      </div>
                                      <ul className="list-disc pl-4 space-y-1.5 text-muted-foreground text-[11px] leading-relaxed">
                                        <li>
                                          <strong className="text-foreground">CI & Automation (No 2FA):</strong> SimpleNS runs installs in headless background processes. For npmjs.com, generate an <em>Automation</em> token (Classic token type &quot;Automation&quot;) or a <em>Granular Access Token</em> configured with <em>No 2FA prompt on install</em> and <em>Read-only</em> permissions.
                                        </li>
                                        <li>
                                          <strong className="text-foreground">Scope Reusability:</strong> A single organization or user token covers all private packages under that scope (e.g. <code>@my-org/*</code>). You do not need a separate token for each package.
                                        </li>
                                        <li>
                                          <strong className="text-foreground">Enterprise Registries:</strong> For Verdaccio, Nexus, or Artifactory, enter an API key or service account token with read permissions.
                                        </li>
                                      </ul>
                                    </PopoverContent>
                                  </Popover>
                                </div>

                                <div className="relative">
                                  <Input
                                    id="custom-npm-token"
                                    type={showToken ? "text" : "password"}
                                    placeholder="npm_xxxxxxxxxxxxxxxxxxxxxxxx"
                                    value={npmToken}
                                    onChange={(e) => setNpmToken(e.target.value)}
                                    required={isPrivate && (!matchedAuth || overrideToken)}
                                    className="pr-10 font-mono text-xs"
                                    disabled={isInstallingCustom}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setShowToken(!showToken)}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                                    tabIndex={-1}
                                  >
                                    {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                  </button>
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <Label htmlFor="custom-registry-url" className="text-xs font-semibold">
                                  Enterprise Registry URL (Optional)
                                </Label>
                                <Input
                                  id="custom-registry-url"
                                  placeholder="https://registry.npmjs.org/ (default)"
                                  value={enterpriseRegistryUrl}
                                  onChange={(e) => setEnterpriseRegistryUrl(e.target.value)}
                                  disabled={isInstallingCustom}
                                />
                              </div>

                              <div className="flex items-center gap-2 pt-1">
                                <input
                                  id="save-token-check"
                                  type="checkbox"
                                  checked={saveToken}
                                  onChange={(e) => setSaveToken(e.target.checked)}
                                  className="rounded text-primary h-4 w-4"
                                  disabled={isInstallingCustom}
                                />
                                <Label htmlFor="save-token-check" className="text-xs font-normal cursor-pointer text-muted-foreground">
                                  Save credentials for {detectedScope || "this registry"} in SimpleNS for background processors and future packages
                                </Label>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex justify-end pt-2">
                      <Button
                        type="submit"
                        disabled={isInstallingCustom || !customPkg.trim()}
                        className="gap-2 text-xs font-semibold"
                      >
                        {isInstallingCustom ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                        {isInstallingCustom ? "Validating & Installing..." : "Install Custom Plugin"}
                      </Button>
                    </div>
                  </form>
                </TabsContent>
              </Tabs>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setInstallModalOpen(false)}
                disabled={installingPkgs.size > 0}
              >
                Cancel
              </Button>
            </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Change Version Dialog */}
      <Dialog open={versionModalOpen} onOpenChange={setVersionModalOpen}>
        <DialogContent>
          <form onSubmit={handleChangeVersion}>
            <DialogHeader>
              <DialogTitle>Change Plugin Version</DialogTitle>
              <DialogDescription>
                Upgrade or downgrade {selectedPlugin?.name} to a specific version.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label htmlFor="target-version">Target Version</Label>
                <Input
                  id="target-version"
                  placeholder="e.g. 1.2.0 or latest"
                  value={targetVersion}
                  onChange={(e) => setTargetVersion(e.target.value)}
                  required
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setVersionModalOpen(false)}
                disabled={updatingVersion}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={updatingVersion || !targetVersion.trim()} className="gap-2">
                {updatingVersion ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {updatingVersion ? "Updating..." : "Update Version"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Provider Reconfiguration Modal — opened after a plugin version upgrade that adds new required credentials */}
      <Dialog open={reconfModalOpen} onOpenChange={(open) => { if (!open) { setReconfModalOpen(false); setReconfData(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Reconfigure providers — Step {reconfStep + 1} of {reconfData?.length ?? 1}
            </DialogTitle>
            <DialogDescription>
              The plugin was upgraded and new required credentials were added. Fill in the missing credentials below.
            </DialogDescription>
          </DialogHeader>
          {reconfData && reconfData[reconfStep] && (
            <div className="space-y-4 py-2">
              <div className="p-3 bg-muted/40 rounded-lg text-xs space-y-1">
                <div><span className="font-semibold">Provider ID:</span> {reconfData[reconfStep].id}</div>
              </div>
              <div className="space-y-3">
                {reconfData[reconfStep].missing_credentials.map((field) => (
                  <div key={field} className="space-y-1.5">
                    <Label htmlFor={`reconf-${field}`}>
                      {field} <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id={`reconf-${field}`}
                      type="password"
                      placeholder={`Enter value for ${field}`}
                      value={reconfCredentials[field] ?? ""}
                      onChange={(e) => setReconfCredentials({ ...reconfCredentials, [field]: e.target.value })}
                    />
                    <p className="text-xs text-muted-foreground">New required credential added in this plugin version.</p>
                  </div>
                ))}
              </div>
            </div>
          )}
          <DialogFooter className="gap-2 flex-wrap">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => { setReconfModalOpen(false); setReconfData(null); }}
              disabled={savingReconf}
            >
              Skip all
            </Button>
            {reconfData && reconfStep < reconfData.length - 1 && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => { setReconfStep(reconfStep + 1); setReconfCredentials({}); }}
                disabled={savingReconf}
              >
                Skip this provider
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              onClick={handleSaveReconfStep}
              disabled={
                savingReconf ||
                !reconfData ||
                reconfData[reconfStep]?.missing_credentials.some((f) => !reconfCredentials[f]?.trim())
              }
              className="gap-1.5"
            >
              {savingReconf && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {reconfStep < (reconfData?.length ?? 1) - 1 ? "Save & Continue" : "Save & Finish"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Uninstall Confirmation Dialog */}
      <AlertDialog open={uninstallDialogOpen} onOpenChange={setUninstallDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Uninstall Plugin</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to uninstall {pluginToUninstall}? This will delete the package from
                .plugins/node_modules. Any providers using this plugin and channel routings that reference those providers will also be deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={uninstalling}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={(e) => {
                e.preventDefault();
                handleUninstall();
              }}
              disabled={uninstalling}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {uninstalling ? "Uninstalling..." : "Uninstall"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
