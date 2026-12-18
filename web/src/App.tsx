import { LOBBY } from "../../src/adapters/web/protocol.ts";
import { Home } from "./Home.tsx";
import { HouseRules } from "./HouseRules.tsx";
import { Scene } from "./Scene.tsx";
import { ScenarioPage } from "./ScenarioPage.tsx";
import { Shelf } from "./Shelf.tsx";
import { Written } from "./Written.tsx";
import { MeBar, useMe, Welcome } from "./Identity.tsx";

// ponytail: one regex instead of a router lib — add one when there are >3 routes.
const SCENE_ROUTE = /^\/c\/([^/]+)\/s\/([^/]+)\/?$/;
/** #100 — a spoiler owner's view of the whole scenario. */
const SCENARIO_ROUTE = /^\/c\/([^/]+)\/scenario\/?$/;
/** ADR-0020 #137 — a book just written: open a campaign with it, or browse. */
const WRITTEN_ROUTE = /^\/written\/([^/]+)\/?$/;

export default function App() {
  // ADR-0018 — a device the server doesn't know names itself or pairs first.
  const me = useMe();
  if (me === undefined) return <main className="min-h-screen bg-canvas text-fg" />;
  if ("anonymous" in me)
    return (
      <main className="min-h-screen bg-canvas text-fg">
        <Welcome />
      </main>
    );
  const m = SCENE_ROUTE.exec(location.pathname);
  const scn = SCENARIO_ROUTE.exec(location.pathname);
  const written = WRITTEN_ROUTE.exec(location.pathname);
  if (written)
    return (
      <main className="min-h-screen bg-canvas text-fg">
        <Written book={decodeURIComponent(written[1]!)} />
      </main>
    );
  if (scn)
    return (
      <main className="min-h-screen bg-canvas text-fg">
        <ScenarioPage campaign={decodeURIComponent(scn[1]!)} />
      </main>
    );
  // A goto home lands on the lobby's own room path; it is still the home page.
  const home = !m || decodeURIComponent(m[1]!) === LOBBY.campaign;
  return (
    <main className="min-h-screen bg-canvas text-fg">
      {!home ? (
        <Scene campaign={decodeURIComponent(m![1]!)} scene={decodeURIComponent(m![2]!)} />
      ) : location.pathname === "/new" ? (
        <Shelf />
      ) : location.pathname === "/rules" ? (
        <HouseRules />
      ) : location.pathname === "/write" || location.pathname === "/find" ? (
        <Scene campaign={LOBBY.campaign} scene={LOBBY.scene} lobby />
      ) : (
        <Home me={<MeBar me={me} />} />
      )}
    </main>
  );
}
