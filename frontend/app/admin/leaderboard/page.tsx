import { AdminWorkspace } from "../../components/admin/admin-workspace";
import { Leaderboard } from "../../components/community/leaderboard";
export default function AdminLeaderboardPage() {
  return (
    <AdminWorkspace>
      <Leaderboard admin />
    </AdminWorkspace>
  );
}
