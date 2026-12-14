import { LOBBY } from "../../src/adapters/web/protocol.ts";
import { Home } from "./Home.tsx";
import { Scene } from "./Scene.tsx";

// ponytail: one regex instead of a router lib — add one when there are >3 routes.
const SCENE_ROUTE = /^\/c\/([^/]+)\/s\/([^/]+)\/?$/;

export default function App() {
  const m = SCENE_ROUTE.exec(location.pathname);
  // A goto home lands on the lobby's own room path; it is still the home page.
  const home = !m || decodeURIComponent(m[1]!) === LOBBY.campaign;
  return (
    <main className="min-h-screen bg-canvas text-fg">
      {!home ? (
        <Scene campaign={decodeURIComponent(m![1]!)} scene={decodeURIComponent(m![2]!)} />
      ) : location.pathname === "/find" ? (
        <Scene campaign={LOBBY.campaign} scene={LOBBY.scene} lobby />
      ) : (
        <Home />
      )}
    </main>
  );
}
