CREATE TABLE facility_agent_eligibility (
  facilityId TEXT PRIMARY KEY REFERENCES facilities(id),
  agentId TEXT NOT NULL REFERENCES agents(id),
  startsOn TEXT NOT NULL,
  endsOn TEXT NOT NULL CHECK(endsOn>=startsOn)
);
