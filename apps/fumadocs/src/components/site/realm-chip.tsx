import type { CSSProperties, ReactNode } from "react";

import { cn } from "@/lib/cn";
import { type RealmId, realmColor } from "@/lib/realms";

interface ChipStyle extends CSSProperties {
  "--realm-accent": string;
}

/**
 * The icon of a realm on a tile tinted with the realm's colour. It fills its
 * parent, which sets the size.
 */
export function RealmChip({
  children,
  className,
  realm,
}: {
  children: ReactNode;
  className?: string;
  realm: RealmId;
}) {
  const style: ChipStyle = { "--realm-accent": realmColor(realm) };
  return (
    <span
      className={cn(
        "flex size-full items-center justify-center rounded-md bg-(--realm-accent)/14 text-(--realm-accent) [&_svg]:size-[70%]",
        className,
      )}
      style={style}
    >
      {children}
    </span>
  );
}
