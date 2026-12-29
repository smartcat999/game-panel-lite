package cs16plugins

import (
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

func TestCS16PluginsCatalogAndAssetSelection(t *testing.T) {
	d := &cs16PluginsDriver{}
	if d.Name() != driver.ProviderCS16Plugins {
		t.Fatalf("unexpected driver name: %q", d.Name())
	}
	tokens := d.ParseTokens("metamod-r, yapb, https://github.com/rehlds/ReHLDS")
	if len(tokens) != 3 || tokens[0] != PackageReHLDS || tokens[1] != PackageMetamodR || tokens[2] != PackageYaPB {
		t.Fatalf("unexpected parsed tokens: %v", tokens)
	}
	assets := []ghAsset{
		{Name: "yapb-4.4.957-windows.exe"},
		{Name: "yapb-4.4.957-windows.zip"},
		{Name: "yapb-4.4.957-linux.tar.xz"},
		{Name: "yapb-4.4.957-extras.zip"},
	}
	picked, format, ok := pickPluginAsset(assets)
	if !ok || picked.Name != "yapb-4.4.957-linux.tar.xz" || format != driver.ArchiveFormatTarGz {
		t.Fatalf("expected linux tar.xz transcoded as tar.gz, got name=%q fmt=%q ok=%v", picked.Name, format, ok)
	}
	mmPicked, mmFmt, mmOK := pickPluginAsset([]ghAsset{{Name: "metamod-bin-1.3.0.149.zip"}})
	if !mmOK || mmPicked.Name != "metamod-bin-1.3.0.149.zip" || mmFmt != driver.ArchiveFormatZip {
		t.Fatalf("expected metamod zip, got %q %q %v", mmPicked.Name, mmFmt, mmOK)
	}
}
