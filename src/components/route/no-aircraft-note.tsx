import { Link } from "@tanstack/react-router";

export function NoAircraftNote() {
  return (
    <p className="text-xs text-foreground">
      A route needs an aircraft.{" "}
      <Link to="/profiles" className="font-semibold text-primary underline">
        Add one in Aircraft & Profiles
      </Link>
      .
    </p>
  );
}
