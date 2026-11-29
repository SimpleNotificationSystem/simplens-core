"use client";

import { useState } from "react";
import useSWR from "swr";
import Link from "next/link";
import { format, formatDistanceToNow } from "date-fns";
import { CalendarClock, Search, Eye, RefreshCw, ArrowUpDown } from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { ChannelBadge } from "@/components/events/channel-badge";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";
import { PageToolbar, PageToolbarSection } from "@/components/ui/page-toolbar";
import {
    Pagination,
    PaginationContent,
    PaginationItem,
    PaginationLink,
    PaginationNext,
    PaginationPrevious,
} from "@/components/ui/pagination";
import type { PaginatedResponse, Notification, PluginMetadata } from "@/lib/types";
import { withBasePath } from "@/lib/utils";
import { apiClient } from "@/lib/api-client";

const fetcher = <T,>(url: string): Promise<T> => apiClient.get(url) as unknown as Promise<T>;

export default function ScheduledPage() {
    const [page, setPage] = useState(1);
    const [channel, setChannel] = useState<string>("all");
    const [provider, setProvider] = useState<string>("all");
    const [search, setSearch] = useState("");
    const [searchInput, setSearchInput] = useState("");
    const [sortBy, setSortBy] = useState<string>("scheduled_at_asc");

    const { data: pluginsData } = useSWR<PluginMetadata>("/api/plugins", fetcher);
    const availableChannels = pluginsData ? Object.keys(pluginsData.channels) : [];
    const availableProviders =
        channel !== "all" && pluginsData?.channels[channel]
            ? pluginsData.channels[channel].providers
            : [];

    const buildUrl = () => {
        const params = new URLSearchParams();
        params.set("page", page.toString());
        params.set("limit", "15");
        params.set("status", "scheduled");
        if (channel !== "all") params.set("channel", channel);
        if (provider !== "all") params.set("provider", provider);
        if (search) params.set("search", search);
        params.set("sortBy", sortBy);
        return `/api/notifications?${params.toString()}`;
    };

    const { data, isLoading, isValidating, error, mutate } = useSWR<PaginatedResponse<Notification>>(
        buildUrl(),
        fetcher,
        { refreshInterval: 10000 }
    );

    const handleSearchChange = (value: string) => {
        setSearchInput(value);
        setSearch(value);
        setPage(1);
    };

    const handleChannelChange = (value: string) => {
        setChannel(value);
        setProvider("all");
        setPage(1);
    };

    const handleProviderChange = (value: string) => {
        setProvider(value);
        setPage(1);
    };

    const handleSortChange = (value: string) => {
        setSortBy(value);
        setPage(1);
    };

    const getRecipientDisplay = (notification: Notification) => {
        const channelMeta = pluginsData?.channels[notification.channel];
        const providerMeta =
            channelMeta?.providers.find((p) => p.id === notification.provider) ||
            channelMeta?.providers.find((p) => p.id === channelMeta.default) ||
            channelMeta?.providers[0];

        if (providerMeta?.recipientFields) {
            const displayField =
                providerMeta.recipientFields.find(
                    (f) => f.name !== "user_id" && notification.recipient[f.name]
                ) || providerMeta.recipientFields[0];

            if (displayField) {
                const value = notification.recipient[displayField.name];
                if (value !== undefined && value !== null && value !== "") {
                    return String(value);
                }
            }
        }

        return String(
            notification.recipient.email ||
                notification.recipient.phone ||
                notification.recipient.user_id ||
                ""
        );
    };

    return (
        <DashboardLayout
            title="Scheduled Notifications"
            description="Pending notifications scheduled for future delivery"
        >
            <div className="space-y-6">
                {/* Toolbar */}
                <PageToolbar className="flex-col sm:flex-row gap-3">
                    <PageToolbarSection className="w-full sm:w-auto sm:flex-1 sm:max-w-md">
                        <div className="relative flex-1">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                            <Input
                                placeholder="Search by notification ID, request ID, client ID/name..."
                                value={searchInput}
                                onChange={(e) => handleSearchChange(e.target.value)}
                                className="pl-9"
                            />
                        </div>
                    </PageToolbarSection>

                    <PageToolbarSection className="w-full sm:w-auto flex-wrap">
                        <Select value={channel} onValueChange={handleChannelChange}>
                            <SelectTrigger className="w-[130px] sm:w-[140px]" aria-label="Filter by channel">
                                <SelectValue placeholder="Channel" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">All Channels</SelectItem>
                                {availableChannels.map((ch) => (
                                    <SelectItem key={ch} value={ch} className="capitalize">
                                        {ch.charAt(0).toUpperCase() + ch.slice(1)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>

                        {channel !== "all" && availableProviders.length > 0 && (
                            <Select value={provider} onValueChange={handleProviderChange}>
                                <SelectTrigger className="w-[140px] sm:w-40" aria-label="Filter by provider">
                                    <SelectValue placeholder="Provider" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">All Providers</SelectItem>
                                    {availableProviders.map((p) => (
                                        <SelectItem key={p.id} value={p.id}>
                                            {p.displayName} ({p.id})
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        )}

                        <Select value={sortBy} onValueChange={handleSortChange}>
                            <SelectTrigger className="w-[185px] sm:w-[200px]" aria-label="Sort by">
                                <ArrowUpDown className="h-4 w-4 mr-2 shrink-0" />
                                <SelectValue placeholder="Sort by" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="scheduled_at_asc">Scheduled (Soonest)</SelectItem>
                                <SelectItem value="scheduled_at_desc">Scheduled (Latest)</SelectItem>
                                <SelectItem value="created_at_desc">Created (Newest)</SelectItem>
                                <SelectItem value="created_at_asc">Created (Oldest)</SelectItem>
                            </SelectContent>
                        </Select>

                        <Button
                            variant="outline"
                            size="icon"
                            onClick={() => mutate()}
                            disabled={isValidating}
                            aria-label="Refresh scheduled notifications"
                            title="Refresh"
                        >
                            <RefreshCw className={isValidating ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
                        </Button>
                    </PageToolbarSection>
                </PageToolbar>

                {/* Table */}
                {isLoading ? (
                    <div className="rounded-md border overflow-x-auto">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Request ID</TableHead>
                                    <TableHead>Channel</TableHead>
                                    <TableHead>Recipient</TableHead>
                                    <TableHead>Scheduled For</TableHead>
                                    <TableHead>Created</TableHead>
                                    <TableHead className="w-[50px]"></TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {[...Array(8)].map((_, i) => (
                                    <TableRow key={i}>
                                        <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                                        <TableCell><Skeleton className="h-5 w-16" /></TableCell>
                                        <TableCell><Skeleton className="h-4 w-40" /></TableCell>
                                        <TableCell><Skeleton className="h-4 w-36" /></TableCell>
                                        <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                                        <TableCell><Skeleton className="h-8 w-8" /></TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                ) : error || !data ? (
                    <Card>
                        <CardContent className="py-8 text-center text-muted-foreground">
                            Failed to load scheduled notifications
                        </CardContent>
                    </Card>
                ) : data.data.length === 0 ? (
                    <Card>
                        <CardContent className="py-12 text-center">
                            <CalendarClock className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
                            <p className="text-lg font-medium">No scheduled notifications</p>
                            <p className="text-sm text-muted-foreground">
                                Pending notifications with a scheduled delivery time will appear here
                            </p>
                        </CardContent>
                    </Card>
                ) : (
                    <div className="rounded-md border overflow-x-auto">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Request ID</TableHead>
                                    <TableHead>Channel</TableHead>
                                    <TableHead>Recipient</TableHead>
                                    <TableHead>Scheduled For</TableHead>
                                    <TableHead>Created</TableHead>
                                    <TableHead className="w-[50px]"></TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {data.data.map((notification) => (
                                    <TableRow key={notification._id}>
                                        <TableCell className="font-mono text-xs">
                                            {notification.request_id.substring(0, 8)}...
                                        </TableCell>
                                        <TableCell>
                                            <ChannelBadge channel={notification.channel} />
                                        </TableCell>
                                        <TableCell className="max-w-[200px] truncate">
                                            {getRecipientDisplay(notification)}
                                        </TableCell>
                                        <TableCell className="text-sm">
                                            {notification.scheduled_at ? (
                                                <div className="flex flex-col">
                                                    <span>
                                                        {format(new Date(notification.scheduled_at), "MMM d, yyyy HH:mm")}
                                                    </span>
                                                    <span className="text-xs text-muted-foreground">
                                                        {formatDistanceToNow(new Date(notification.scheduled_at), {
                                                            addSuffix: true,
                                                        })}
                                                    </span>
                                                </div>
                                            ) : (
                                                "-"
                                            )}
                                        </TableCell>
                                        <TableCell className="text-sm text-muted-foreground">
                                            {format(new Date(notification.created_at), "MMM d, HH:mm")}
                                        </TableCell>
                                        <TableCell>
                                            <Link href={withBasePath(`/events/${notification._id}`)}>
                                                <Button variant="ghost" size="icon">
                                                    <Eye className="h-4 w-4" />
                                                </Button>
                                            </Link>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                )}

                {/* Pagination */}
                {data && data.totalPages > 1 && (
                    <Pagination>
                        <PaginationContent>
                            <PaginationItem>
                                <PaginationPrevious
                                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                                    className={page === 1 ? "pointer-events-none opacity-50" : "cursor-pointer"}
                                />
                            </PaginationItem>
                            {(() => {
                                const totalPages = data.totalPages;
                                const maxButtons = 5;
                                const startPage = Math.max(
                                    1,
                                    Math.min(page - Math.floor(maxButtons / 2), totalPages - maxButtons + 1)
                                );
                                const endPage = Math.min(totalPages, startPage + maxButtons - 1);

                                return [...Array(endPage - startPage + 1)].map((_, i) => {
                                    const pageNum = startPage + i;
                                    return (
                                        <PaginationItem key={pageNum}>
                                            <PaginationLink
                                                onClick={() => setPage(pageNum)}
                                                isActive={page === pageNum}
                                                className="cursor-pointer"
                                            >
                                                {pageNum}
                                            </PaginationLink>
                                        </PaginationItem>
                                    );
                                });
                            })()}
                            <PaginationItem>
                                <PaginationNext
                                    onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
                                    className={
                                        page === data.totalPages ? "pointer-events-none opacity-50" : "cursor-pointer"
                                    }
                                />
                            </PaginationItem>
                        </PaginationContent>
                    </Pagination>
                )}

                {/* Results info */}
                {data && (
                    <p className="text-sm text-muted-foreground text-center">
                        Showing {data.data.length} of {data.total} scheduled notifications
                    </p>
                )}
            </div>
        </DashboardLayout>
    );
}
