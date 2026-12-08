package addonmirror

import (
	// Register built-in upstream addon/server drivers and HTTP sub-drivers cleanly by subpackage.
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/bedrock"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/cs2plugins"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/fabricmc"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/factorio"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/factoriomods"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/ficsit"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/forge"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/http"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/mindustry"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/modio"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/modrinth"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/neoforge"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/openttd"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/papermc"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/purpur"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/sevendaysmods"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/steam"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/terraria"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/thunderstore"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/tmodloader"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/umod"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/vanilla"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/vintagestory"
	_ "github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/providers/vintagestorymods"
)
