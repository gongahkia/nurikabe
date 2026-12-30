import { useRef, useState } from "react";
import { Badge, Button, Input, Card, Empty } from "@/components";
import { useHistory } from "@/hooks";
import { PageLayout } from "@/layouts";
import { MessageCircleIcon, Search } from "lucide-react";
import moment from "moment";
import { useNavigate } from "react-router-dom";

const ChatSearch = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const close = () => { onChange(""); setOpen(false); };
  return (
    <div role="search" className={`relative h-9 shrink-0 overflow-hidden rounded-md border transition-[width,border-color] duration-[220ms] ease-[cubic-bezier(.2,.8,.2,1)] ${open ? "w-[280px] border-border" : "w-9 border-transparent"}`}>
      <Button variant="ghost" size="icon" className="absolute -left-px -top-px z-10 size-9 text-muted-foreground" title={open ? "Close search" : "Search chats"} aria-label={open ? "Close search" : "Search chats"} aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()} onClick={() => { if (open) close(); else { setOpen(true); input.current?.focus(); } }}><Search className="size-4" /></Button>
      <Input ref={input} type="text" aria-label="Search chats" placeholder="Search chats" tabIndex={open ? 0 : -1} aria-hidden={!open} value={value}
        className={`h-full w-[278px] border-0 bg-transparent pl-9 !outline-none focus-visible:ring-0 ${open ? "" : "opacity-0"}`}
        onChange={(e) => onChange(e.target.value)} onBlur={() => { if (!value) setOpen(false); }}
        onKeyDown={(e) => { if (e.key === "Escape") { close(); e.currentTarget.blur(); } }} />
    </div>
  );
};

const Dashboard = () => {
  const conversations = useHistory();
  const navigate = useNavigate();
  const query = conversations.search.trim().toLowerCase();
  const matching = query ? conversations.conversations.filter((doc) => // titles and message text
    doc.title.toLowerCase().includes(query) || doc.messages.some((m) => m.content.toLowerCase().includes(query))) : conversations.conversations;
  // Group conversations by date
  const groupedConversations = matching.reduce(
    (acc, doc) => {
      const dateKey = moment(doc.updatedAt).format("YYYY-MM-DD");
      if (!acc[dateKey]) {
        acc[dateKey] = [];
      }
      acc[dateKey].push(doc);
      return acc;
    },
    {} as Record<string, typeof conversations.conversations>
  );

  // Sort dates in descending order (most recent first)
  const sortedDates = Object.keys(groupedConversations).sort((a, b) =>
    moment(b).diff(moment(a))
  );

  return (
    <PageLayout
      title="Chats"
      rightSlot={conversations.conversations.length > 0 && <ChatSearch value={conversations.search} onChange={conversations.setSearch} />}
    >
      <>
        {conversations.conversations.length === 0 ? (
          <Empty
            isLoading={conversations.isLoading}
            icon={MessageCircleIcon}
            title="No chats yet"
            description="Show the bar with your shortcut, then type, talk, or attach a screenshot."
          />
        ) : (
          <div className="flex flex-col gap-6 pb-8">
            {matching.length === 0 && <p role="status" className="text-sm text-muted-foreground">No chats match “{conversations.search.trim()}”.</p>}
            {sortedDates.map((dateKey) => (
                <div key={dateKey} className="flex flex-col gap-3">
                  <p className="text-xs text-muted-foreground select-none font-medium">
                    {moment(dateKey).format("ddd, MMM D")}
                  </p>
                  <div className="grid grid-cols-1 gap-3">
                    {groupedConversations[dateKey].map((doc, i) => (
                      <Card
                        key={doc.id}
                        style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}
                        className="nk-enter hover:-translate-y-px transition-[transform,border-color] duration-150 shadow-none select-none p-4 gap-0 group relative transition-colors !bg-black/5 dark:!bg-white/5 hover:!border-primary/50 cursor-pointer"
                        onClick={() => navigate(`/chats/view/${doc.id}`)}
                      >
                        <div className="flex items-center justify-between">
                          <p className="line-clamp-1 text-sm mr-8">
                            {doc.title}
                          </p>
                          <div className="flex items-center gap-1">
                            <Badge variant="outline" className="text-xs">
                              {doc.messages.length} messages
                            </Badge>
                            <Badge variant="outline" className="text-xs">
                              {moment(doc.updatedAt).format("hh:mm A")}
                            </Badge>
                          </div>
                        </div>
                      </Card>
                    ))}
                  </div>
                </div>
              ))}
          </div>
        )}
      </>
    </PageLayout>
  );
};

export default Dashboard;
