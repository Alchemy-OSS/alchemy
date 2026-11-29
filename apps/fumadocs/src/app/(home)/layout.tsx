import { MobileBar } from "@/components/site/mobile-bar";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteHeader } from "@/components/site/site-header";

export default function Layout({ children }: LayoutProps<"/">) {
  return (
    <>
      <SiteHeader />
      <main className="flex min-w-0 flex-1 flex-col">{children}</main>
      <SiteFooter />
      <MobileBar />
    </>
  );
}
