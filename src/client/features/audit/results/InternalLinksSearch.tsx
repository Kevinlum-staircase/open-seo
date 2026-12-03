import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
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
  getInArticleOrphans,
  searchPageText,
} from "@/serverFunctions/contentLibrary";

// The text search and the in-article orphans list of the Internal links tab.

export function TextSearch({
  projectId,
  auditId,
}: {
  projectId: string;
  auditId: string;
}) {
  const [phrase, setPhrase] = useState("");
  const [notLinkingTo, setNotLinkingTo] = useState("");
  const [submitted, setSubmitted] = useState<{
    query: string;
    notLinkingTo: string;
  } | null>(null);
  const search = useQuery({
    queryKey: ["content-library", "search", projectId, auditId, submitted],
    queryFn: () =>
      searchPageText({
        data: {
          projectId,
          auditId,
          query: submitted!.query,
          notLinkingTo: submitted!.notLinkingTo || undefined,
        },
      }),
    enabled: submitted !== null,
  });
  return (
    <Section
      title="Pages that mention a phrase"
      hint="Find articles that talk about a topic, and leave out the ones that already link to the page covering it."
    >
      <SearchForm
        onSubmit={() => {
          if (phrase.trim().length >= 2) {
            setSubmitted({
              query: phrase.trim(),
              notLinkingTo: notLinkingTo.trim(),
            });
          }
        }}
        submitLabel="Search"
        busy={search.isFetching}
      >
        <Input
          value={phrase}
          onChange={(event) => setPhrase(event.target.value)}
          placeholder="water rates"
          aria-label="Phrase"
        />
        <Input
          value={notLinkingTo}
          onChange={(event) => setNotLinkingTo(event.target.value)}
          placeholder="Doesn't link to… (optional)"
          aria-label="Doesn't link to"
        />
      </SearchForm>
      {search.isError ? (
        <p className="text-sm text-destructive">The search failed.</p>
      ) : null}
      {search.data && (
        <div className="space-y-2">
          <p className="text-sm">
            {search.data.matchedPages} pages mention it (
            {search.data.totalMentions} times).
            {search.data.excludedAlreadyLinking > 0 &&
              ` ${search.data.excludedAlreadyLinking} already link in their text and are left out.`}
          </p>
          <TableCard>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Page</TableHead>
                  <TableHead>Snippets</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {search.data.pages.map((page) => (
                  <TableRow key={page.url}>
                    <TableCell className="max-w-xs break-all">
                      {page.url}
                      <div className="text-xs text-muted-foreground">
                        {page.mentions}{" "}
                        {page.mentions === 1 ? "mention" : "mentions"}
                        {page.linksToTarget === "menu-only" &&
                          ", links only from a menu"}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {page.snippets.map((snippet) => (
                        <div key={snippet}>{snippet}</div>
                      ))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
          {search.data.truncated && (
            <p className="text-sm text-muted-foreground">
              More pages match. Narrow the phrase to see them.
            </p>
          )}
          <Notes notes={search.data.notes} />
        </div>
      )}
    </Section>
  );
}

export function Orphans({
  projectId,
  auditId,
}: {
  projectId: string;
  auditId: string;
}) {
  const orphans = useQuery({
    queryKey: ["content-library", "orphans", projectId, auditId],
    queryFn: () => getInArticleOrphans({ data: { projectId, auditId } }),
  });
  return (
    <Section
      title="Pages no article links to"
      hint="Pages with no link from another page's article text. They may only be reachable from a menu."
    >
      {orphans.isError ? (
        <p className="text-sm text-destructive">Could not load this list.</p>
      ) : null}
      {orphans.data && (
        <div className="space-y-2">
          {orphans.data.pages.length > 0 ? (
            <>
              <p className="text-sm">
                {orphans.data.total}{" "}
                {orphans.data.total === 1 ? "page" : "pages"}
                {orphans.data.total > orphans.data.pages.length
                  ? `, showing ${orphans.data.pages.length}`
                  : ""}
                .
              </p>
              <TableCard>
                <Table>
                  <TableBody>
                    {orphans.data.pages.map((page) => (
                      <TableRow key={page.url}>
                        <TableCell className="max-w-xs break-all">
                          {page.url}
                          <div className="text-xs text-muted-foreground">
                            {page.title}
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground">
                          {page.menuLinks > 0
                            ? `${page.menuLinks} menu ${page.menuLinks === 1 ? "link" : "links"}`
                            : "no links"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableCard>
            </>
          ) : (
            !orphans.data.notes.length && (
              <p className="text-sm text-muted-foreground">None found.</p>
            )
          )}
          <Notes notes={orphans.data.notes} />
        </div>
      )}
    </Section>
  );
}
