import ReplayClient from "./ReplayClient";

export default async function ReplayPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  return <ReplayClient sessionId={params.id} />;
}
