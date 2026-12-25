import { PrismaClient, SubscriptionStatus } from "@prisma/client";

const prisma = new PrismaClient();

const SERVICES = [
  {
    id: 1,
    code: "SERVICE_1",
    name: "Service 1",
    description:
      "Mandatory delivery to Provider 1, plus 2 providers rotated fairly from Providers 2, 3, and 4.",
  },
  {
    id: 2,
    code: "SERVICE_2",
    name: "Service 2",
    description:
      "Mandatory delivery to Provider 5, plus 2 providers rotated fairly from Providers 6, 7, and 8.",
  },
  {
    id: 3,
    code: "SERVICE_3",
    name: "Service 3",
    description:
      "Mandatory delivery to Providers 1 and 4, plus 1 provider rotated fairly from Providers 2, 3, 5, 6, 7, and 8.",
  },
] as const;

const PROVIDERS = [
  { id: 1, name: "Provider 1", services: [1, 3] },
  { id: 2, name: "Provider 2", services: [1, 3] },
  { id: 3, name: "Provider 3", services: [1, 3] },
  { id: 4, name: "Provider 4", services: [1, 3] },
  { id: 5, name: "Provider 5", services: [2, 3] },
  { id: 6, name: "Provider 6", services: [2, 3] },
  { id: 7, name: "Provider 7", services: [2, 3] },
  { id: 8, name: "Provider 8", services: [2, 3] },
] as const;

const ALLOCATION_RULES = [
  {
    serviceId: 1,
    requiredProvidersPerLead: 3,
    mandatoryProviderIds: [1],
    poolProviderIds: [2, 3, 4],
  },
  {
    serviceId: 2,
    requiredProvidersPerLead: 3,
    mandatoryProviderIds: [5],
    poolProviderIds: [6, 7, 8],
  },
  {
    serviceId: 3,
    requiredProvidersPerLead: 3,
    mandatoryProviderIds: [1, 4],
    poolProviderIds: [2, 3, 5, 6, 7, 8],
  },
] as const;

async function main() {
  console.log("Seeding Prowider PostgreSQL database...");

  // Ensure DB-level CHECK constraints exist even if db push was used instead of migrate
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'providers_monthly_quota_positive'
      ) THEN
        ALTER TABLE "providers"
        ADD CONSTRAINT "providers_monthly_quota_positive" CHECK ("monthly_quota" > 0);
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'providers_leads_used_within_quota'
      ) THEN
        ALTER TABLE "providers"
        ADD CONSTRAINT "providers_leads_used_within_quota"
        CHECK ("leads_used" >= 0 AND "leads_used" <= "monthly_quota");
      END IF;
    END $$;
  `);

  for (const service of SERVICES) {
    await prisma.service.upsert({
      where: { id: service.id },
      update: {
        code: service.code,
        name: service.name,
        description: service.description,
      },
      create: {
        id: service.id,
        code: service.code,
        name: service.name,
        description: service.description,
      },
    });
  }

  for (const provider of PROVIDERS) {
    await prisma.provider.upsert({
      where: { id: provider.id },
      update: {
        code: `PROVIDER_${provider.id}`,
        name: provider.name,
        email: `provider${provider.id}@prowider.demo`,
      },
      create: {
        id: provider.id,
        code: `PROVIDER_${provider.id}`,
        name: provider.name,
        email: `provider${provider.id}@prowider.demo`,
        isActive: true,
        monthlyQuota: 10,
        leadsUsed: 0,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    for (const serviceId of provider.services) {
      await prisma.providerService.upsert({
        where: {
          providerId_serviceId: {
            providerId: provider.id,
            serviceId,
          },
        },
        update: {},
        create: {
          providerId: provider.id,
          serviceId,
        },
      });
    }
  }

  // Upsert allocation rules WITHOUT resetting rotationCursor if already present!
  for (const rule of ALLOCATION_RULES) {
    await prisma.serviceAllocationRule.upsert({
      where: { serviceId: rule.serviceId },
      update: {
        requiredProvidersPerLead: rule.requiredProvidersPerLead,
        mandatoryProviderIds: [...rule.mandatoryProviderIds],
        poolProviderIds: [...rule.poolProviderIds],
      },
      create: {
        serviceId: rule.serviceId,
        requiredProvidersPerLead: rule.requiredProvidersPerLead,
        mandatoryProviderIds: [...rule.mandatoryProviderIds],
        poolProviderIds: [...rule.poolProviderIds],
        rotationCursor: -1,
        totalAssignedLeads: 0,
      },
    });
  }

  console.log("Seed completed: 3 services, 8 providers, and 3 persistent allocation rules.");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
