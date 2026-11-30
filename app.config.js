// Dynamic additions to app.json (Expo merges them at build time).
//
// The Local Network permission prompt is only needed while developing against a Flask server on your
// Mac (EXPO_PUBLIC_API_BASE_URL=http://192.168.x.x:5000). Builds that use the deployed https server
// don't ask for it, so patients never see a confusing "find devices on your network" prompt.
module.exports = ({ config }) => {
  const api = process.env.EXPO_PUBLIC_API_BASE_URL || '';
  const usesLocalServer = /^http:\/\//i.test(api.trim());
  if (!usesLocalServer) return config;
  return {
    ...config,
    ios: {
      ...config.ios,
      infoPlist: {
        ...config.ios.infoPlist,
        NSLocalNetworkUsageDescription:
          'Kinetic connects to your computer on this Wi-Fi network while you are developing and testing the app.',
      },
    },
  };
};
