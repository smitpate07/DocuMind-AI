import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import type { User } from "@supabase/supabase-js";
import { BarChart3, KeyRound, LayoutDashboard, LogOut, Moon, Sun } from "lucide-react";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ThemeChoice } from "@/lib/theme";
import { AiKeyDialog } from "@/components/workspace/AiKeyDialog";
import { clearAiKeys, keyHint, useAiKeys } from "@/lib/ai-keys";

function displayName(user: User) {
  const username = user.user_metadata?.["username"] as string | undefined;
  const fullName = user.user_metadata?.["full_name"] as string | undefined;
  return username || fullName || user.email?.split("@")[0] || "Account";
}

function initials(name: string) {
  const parts = name.replace(/[_.-]+/g, " ").trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

const THEMES: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];

/**
 * Avatar button with the account menu. Pass `theme` to show the Light/Dark switch (workspace only;
 * the rest of the site is dark by design). Pass `showWorkspaceLink` on pages outside the workspace.
 */
export function ProfileMenu({
  user,
  theme,
  showWorkspaceLink = false,
}: {
  user: User;
  theme?: { choice: ThemeChoice; choose: (choice: ThemeChoice) => void };
  showWorkspaceLink?: boolean;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const name = displayName(user);
  const aiKeys = useAiKeys();
  const [keyDialog, setKeyDialog] = useState(false);

  async function signOut() {
    clearAiKeys(); // the AI key never outlives the session on this browser
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Account menu"
        className="glow-border flex h-9 w-9 items-center justify-center rounded-full bg-primary/15 font-display text-xs font-medium text-primary outline-hidden transition-colors hover:bg-primary/25 focus-visible:ring-2 focus-visible:ring-ring"
      >
        {initials(name)}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-60">
        <DropdownMenuLabel className="font-normal">
          <div className="truncate text-sm font-medium">{name}</div>
          {user.email && <div className="truncate text-xs text-muted-foreground">{user.email}</div>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {showWorkspaceLink && (
          <DropdownMenuItem asChild>
            <Link to="/workspace" className="cursor-pointer">
              <LayoutDashboard className="h-4 w-4" /> Workspace
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <Link to="/usage" className="cursor-pointer">
            <BarChart3 className="h-4 w-4" /> Usage
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setKeyDialog(true)} className="cursor-pointer">
          <KeyRound className="h-4 w-4" />
          <span className="flex-1">AI provider & key</span>
          <span className="font-mono text-[10px] text-muted-foreground">
            {aiKeys ? `${aiKeys.provider} ${keyHint(aiKeys.apiKey)}` : "not set"}
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {theme && (
          <>
            <DropdownMenuLabel className="text-[10px] font-normal uppercase tracking-[0.16em] text-muted-foreground">
              Appearance
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup value={theme.choice} onValueChange={(value) => theme.choose(value as ThemeChoice)}>
              {THEMES.map(({ value, label, icon: Icon }) => (
                <DropdownMenuRadioItem key={value} value={value} className="cursor-pointer">
                  <Icon className="mr-2 h-4 w-4" /> {label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={signOut} className="cursor-pointer text-destructive focus:text-destructive">
          <LogOut className="h-4 w-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <AiKeyDialog open={keyDialog} onOpenChange={setKeyDialog} />
    </>
  );
}
