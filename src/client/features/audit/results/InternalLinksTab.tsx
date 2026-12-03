import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import {
  Table,
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import {
  Notes,
  SearchForm,
  Section,
} from "@/client/features/audit/results/InternalLinksParts";
import {
  Orphans,
  TextSearch,
} from "@/client/features/audit/results/InternalLinksSearch";
import { getLinksToPage, getPageLinks } from "@/serverFunctions/contentLibrary";

// The Internal links tab (specs/0020): what the audit kept of every page's
// content and links. Plain tables; menu and footer links are collapsed.

function Anchor({ children }: { children: ReactNode }) {
  return <span className="break-words">{children}</span>;
}

type LinkTableRow = {
  key: string;
  page: string;
  title?: string;
  anchor: string | null;
  inContent: boolean;
  note?: string | null;
};

function LinkTable({
  rows,
  pageHeader,
}: {
  rows: LinkTableRow[];
  pageHeader: string;
}) {
  const [showMenu, setShowMenu] = useState(false);
  const articleRows = rows.filter((row) => row.inContent);
  const menuRows = rows.length - articleRows.length;
  const shown = showMenu ? rows : articleRows;
  return (
    <div className="space-y-2">
      {shown.length > 0 ? (
        <TableCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{pageHeader}</TableHead>
                <TableHead>Link text</TableHead>
                <TableHead>Where</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((row) => (
                <TableRow key={row.key}>
                  <TableCell className="max-w-xs break-all">
                    {row.page}
                    {row.title ? (
                      <div className="text-xs text-muted-foreground">
                        {row.title}
                      </div>
                    ) : null}
                    {row.note ? (
                      <div className="text-xs text-muted-foreground">
                        {row.note}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Anchor>{row.anchor ?? "—"}</Anchor>
                  </TableCell>
                  <TableCell>{row.inContent ? "Article" : "Menu"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      ) : (
        <p className="text-sm text-muted-foreground">
          No links in article text.
        </p>
      )}
      {menuRows > 0 && (
        <Button
          variant="link"
          size="sm"
          onClick={() => setShowMenu((current) => !current)}
        >
          {showMenu ? "Hide" : "Show"} {menuRows} menu and sidebar{" "}
          {menuRows === 1 ? "link" : "links"}
        </Button>
      )}
    </div>
  );
}

function PageLookup({
  projectId,
  auditId,
}: {
  projectId: string;
  auditId: string;
}) {
  const [input, setInput] = useState("");
  const [url, setUrl] = useState("");
  const to = useQuery({
    queryKey: ["content-library", "links-to", projectId, auditId, url],
    queryFn: () => getLinksToPage({ data: { projectId, auditId, url } }),
    enabled: url !== "",
  });
  const from = useQuery({
    queryKey: ["content-library", "links-from", projectId, auditId, url],
    queryFn: () => getPageLinks({ data: { projectId, auditId, url } }),
    enabled: url !== "",
  });
  const page = from.data?.page;
  return (
    <Section
      title="Links to and from a page"
      hint="Enter a page address or path. Links to its other addresses (trailing slash, www, an old redirected URL) are included."
    >
      <SearchForm
        onSubmit={() => setUrl(input.trim())}
        submitLabel="Look up"
        busy={to.isFetching || from.isFetching}
      >
        <Input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="/home-equity"
          aria-label="Page address"
        />
      </SearchForm>
      {to.isError || from.isError ? (
        <p className="text-sm text-destructive">The lookup failed.</p>
      ) : null}
      {to.data && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium">Pages linking to it</h4>
          <LinkTable
            pageHeader="Linking page"
            rows={to.data.links.map((link, index) => ({
              key: `${link.url}-${link.linkedAs}-${index}`,
              page: link.url,
              title: link.title,
              anchor: link.anchor,
              inContent: link.inContent,
              note: link.variantOf
                ? `Linked as ${link.linkedAs} (${link.variantOf})`
                : null,
            }))}
          />
          {to.data.counts.siteWide > 0 && (
            <p className="text-sm text-muted-foreground">
              Plus {to.data.counts.siteWide} menu and footer links on every
              page.
            </p>
          )}
          <Notes notes={to.data.notes} />
        </div>
      )}
      {page && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium">Links on the page</h4>
          <LinkTable
            pageHeader="Links to"
            rows={page.outgoing.map((link, index) => ({
              key: `${link.to}-${index}`,
              page: link.to,
              anchor: link.text,
              inContent: link.inContent,
            }))}
          />
        </div>
      )}
    </Section>
  );
}

export function InternalLinksTab({
  projectId,
  auditId,
  tabs,
}: {
  projectId: string;
  auditId: string;
  tabs: ReactNode;
}) {
  return (
    <TableCard>
      {tabs}
      <div className="space-y-8 p-4">
        <PageLookup projectId={projectId} auditId={auditId} />
        <TextSearch projectId={projectId} auditId={auditId} />
        <Orphans projectId={projectId} auditId={auditId} />
      </div>
    </TableCard>
  );
}
