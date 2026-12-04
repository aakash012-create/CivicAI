from __future__ import annotations


CATEGORIES = [
    "Roads",
    "Waste",
    "Street lighting",
    "Water",
    "Public safety",
    "Cybercrime / Online fraud",
    "Government services",
    "Health & medical",
    "Education",
    "Consumer & company complaints",
    "Telecom & internet",
    "Environment & pollution",
    "Housing & land",
    "Employment & labour",
    "Women & child safety",
    "Other",
]

AUTO_DESTINATION = "Automatic recommendation"
ROUTING_DESTINATIONS = [
    "Municipal / local government",
    "Public Works / roads department",
    "District Magistrate (DM) / district administration",
    "Minister / elected representative office",
    "Police station / police department",
    "Police cybercrime cell",
    "Health department / hospital grievance desk",
    "Education department / school authority",
    "Water / electricity / utility provider",
    "Company customer grievance office",
    "Consumer protection office",
    "Telecom provider / grievance office",
    "Environment / pollution control office",
    "Housing / land / revenue authority",
    "Labour department",
    "Women & child protection office",
    "Other office / not sure",
]

DEFAULT_DESTINATION_BY_CATEGORY = {
    "Roads": "Public Works / roads department",
    "Waste": "Municipal / local government",
    "Street lighting": "Municipal / local government",
    "Water": "Water / electricity / utility provider",
    "Public safety": "Police station / police department",
    "Cybercrime / Online fraud": "Police cybercrime cell",
    "Government services": "District Magistrate (DM) / district administration",
    "Health & medical": "Health department / hospital grievance desk",
    "Education": "Education department / school authority",
    "Consumer & company complaints": "Company customer grievance office",
    "Telecom & internet": "Telecom provider / grievance office",
    "Environment & pollution": "Environment / pollution control office",
    "Housing & land": "Housing / land / revenue authority",
    "Employment & labour": "Labour department",
    "Women & child safety": "Women & child protection office",
    "Other": "District Magistrate (DM) / district administration",
}

# Reports about online, company, and government services often have no physical pin.
LOCATION_OPTIONAL_CATEGORIES = {
    "Cybercrime / Online fraud",
    "Government services",
    "Health & medical",
    "Education",
    "Consumer & company complaints",
    "Telecom & internet",
    "Employment & labour",
    "Other",
}

PRIVATE_CATEGORIES = {
    "Cybercrime / Online fraud",
    "Government services",
    "Health & medical",
    "Consumer & company complaints",
    "Employment & labour",
    "Women & child safety",
}


def suggested_destination(category: str) -> str:
    return DEFAULT_DESTINATION_BY_CATEGORY.get(category, DEFAULT_DESTINATION_BY_CATEGORY["Other"])
