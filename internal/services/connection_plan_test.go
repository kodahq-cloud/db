package services

import (
	"testing"

	"github.com/kodahq-cloud/db/internal/store"
)

type stubPlanChecker struct {
	pro bool
}

func (s stubPlanChecker) IsProActive() bool {
	return s.pro
}

func TestConnectionService_FreeVsProDriverRestrictions(t *testing.T) {
	localStore, err := store.NewLocalStoreWithPath(":memory:")
	if err != nil {
		t.Fatalf("failed to create memory store: %v", err)
	}
	defer localStore.Close()

	svc := NewConnectionService(localStore, nil, nil)
	svc.SetPlanChecker(stubPlanChecker{pro: false})

	freeDrivers := []string{"mysql", "mariadb", "sqlite"}
	for _, drv := range freeDrivers {
		if err := svc.ensureDriverAllowed(drv); err != nil {
			t.Errorf("expected free driver %q to be allowed, got error: %v", drv, err)
		}
	}

	proDrivers := []string{"postgres", "mssql", "oracle", "clickhouse", "mongodb", "redis", "vault", "qdrant", "elasticsearch"}
	for _, drv := range proDrivers {
		if err := svc.ensureDriverAllowed(drv); err == nil {
			t.Errorf("expected pro driver %q to be blocked on free tier", drv)
		}
		if _, err := svc.SaveConnection(store.ConnectionConfig{Name: "test", Driver: drv}); err == nil {
			t.Errorf("expected SaveConnection for %q to fail on free tier", drv)
		}
		if _, err := svc.TestConnection(store.ConnectionConfig{Name: "test", Driver: drv}); err == nil {
			t.Errorf("expected TestConnection for %q to fail on free tier", drv)
		}
	}

	// Pro user should unlock all drivers
	svc.SetPlanChecker(stubPlanChecker{pro: true})
	for _, drv := range proDrivers {
		if err := svc.ensureDriverAllowed(drv); err != nil {
			t.Errorf("expected pro driver %q to be allowed for pro user, got: %v", drv, err)
		}
	}
}
