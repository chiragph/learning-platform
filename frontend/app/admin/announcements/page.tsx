import { AdminWorkspace } from "../../components/admin/admin-workspace";
import { AnnouncementManager } from "../../components/community/announcement-manager";
export default function AnnouncementsPage() {
  return (
    <AdminWorkspace>
      <AnnouncementManager />
    </AdminWorkspace>
  );
}
