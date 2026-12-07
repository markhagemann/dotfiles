{
  config,
  lib,
  pkgs,
  ...
}:

with lib;

let
  cfg = config.modules.desktop.umbriel;
in
{
  options.modules.desktop.umbriel = {
    enable = lib.mkEnableOption "Enable Umbriel window manager";
    outputs = lib.mkOption {
      type = lib.types.listOf (
        lib.types.submodule {
          options = {
            name = lib.mkOption { type = lib.types.str; };
            identifier = lib.mkOption { type = lib.types.str; };
            mode = lib.mkOption { type = lib.types.str; };
            position = lib.mkOption { type = lib.types.str; };
            vrrOnDemand = lib.mkOption {
              type = lib.types.bool;
              default = false;
            };
            bar = lib.mkOption {
              type = lib.types.bool;
              default = false;
              description = "This is the monitor where the DMS bar should appear";
            };
          };
        }
      );
      default = [ ];
      description = "Monitor output configurations";
    };
  };

  config = mkIf cfg.enable {
    environment.systemPackages = with pkgs; [
      bibata-cursors
      qt6.qtmultimedia
    ];

    programs.umbriel = {
      enable = true;
    };

    services.xserver.enable = true;
  };
}
