import GameClient from "./GameClient";

export default async function GamePage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  return <GameClient sessionId={params.id} />;
}
