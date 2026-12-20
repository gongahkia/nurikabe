import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { countConversations, getAllSystemPrompts } from "@/lib/database";

export const useMenuItems = () => {
  const route = useLocation().pathname;
  const [counts, setCounts] = useState<{ chats?: number; prompts?: number }>({});
  useEffect(() => { // refresh badges on navigation
    Promise.all([countConversations(), getAllSystemPrompts()])
      .then(([chats, prompts]) => setCounts({ chats, prompts: prompts.length }))
      .catch(() => setCounts({}));
  }, [route]);
  const menu: { label: string; href: string; count?: number }[] = [
    { label: "Setup", href: "/dashboard" },
    { label: "Chats", href: "/chats", count: counts.chats },
    { label: "Prompts", href: "/system-prompts", count: counts.prompts },
    { label: "Settings", href: "/settings" },
  ];
  return { menu };
};
