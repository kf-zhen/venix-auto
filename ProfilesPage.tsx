import { fullName } from "../../core/profiles/details";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { AiKeyLine } from "@/components/AiKey";
import { api } from "@/api";

export function ProfilesPage() {
  const profiles = useQuery({
    queryKey: ["profiles"],
    queryFn: async () => (await api.profiles.$get()).json(),
  });

  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Profiles</h1>
        <div className="flex gap-2">
          <Button variant="outline" asChild>
            <Link to="/apply">Apply</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link to="/answers">Common answers</Link>
          </Button>
          <Button asChild>
            <Link to="/profiles/new">New profile</Link>
          </Button>
        </div>
      </div>

      {profiles.data?.length === 0 && (
        <p className="text-muted-foreground">No profiles yet. Create one to get started.</p>
      )}

      <ul className="grid gap-3 sm:grid-cols-2">
        {profiles.data?.map((p) => (
          <li key={p.id}>
            <Link to={`/profiles/${p.id}`}>
              <Card className="transition-colors hover:bg-accent">
                <CardContent className="flex items-center gap-4">
                  <ProfileAvatar initials={p.avatar.initials} color={p.avatar.color} />
                  <span className="font-medium">{fullName(p.details.personal)}</span>
                </CardContent>
              </Card>
            </Link>
          </li>
        ))}
      </ul>

      <AiKeyLine />
    </section>
  );
}
