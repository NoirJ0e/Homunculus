import { LOBBY } from "../../src/adapters/web/protocol.ts";
import { Scene } from "./Scene.tsx";

// ponytail: one regex instead of a router lib — add one when there are >3 routes.
const SCENE_ROUTE = /^\/c\/([^/]+)\/s\/([^/]+)\/?$/;

export default function App() {
  const m = SCENE_ROUTE.exec(location.pathname);
  return (
    <main className="min-h-screen bg-stone-950 text-stone-200">
      {m ? (
        <Scene campaign={decodeURIComponent(m[1]!)} scene={decodeURIComponent(m[2]!)} />
      ) : (
        <Scene campaign={LOBBY.campaign} scene={LOBBY.scene} lobby />
      )}
    </main>
  );
}
