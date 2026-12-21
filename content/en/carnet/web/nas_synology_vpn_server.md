---
categories : ["Self-hosting"]
Tags : ["NAS","Synology","VPN"]
title : "Set up a VPN access with a Synology NAS"
date : 2024-02-21
draft : false
toc: true
---

In this article, you'll find all the information you need to set up VPN access using a Synology NAS (and more specifically the [OpenVPN](https://openvpn.net/faq/what-is-openvpn/) protocol as VPN server and an Android phone as client.

 <!--more-->

# Objective

To set up the needed elements, we will perform the following steps:
1. Create a specific user (named **vpn**) for VPN access.
2. Install the [VPN Server](https://www.synology.com/fr-fr/dsm/packages/VPNCenter) application .
3. Install a [Let's Encrypt](https://letsencrypt.org/) certificate
4. Setting up the [VPN Server](https://www.synology.com/fr-fr/dsm/packages/VPNCenter) application
5. Installing and configuring VPN access on the phone (Android)

# Create a specific user for VPN access

We're going to create a local user, named **vpn**, on the NAS specifically to access the VPN server, so that we can limit rights if necessary.

To create the **vpn** user:
1. Click on the `Main menu` (top left on the main screen)
2. Click on the `Control Panel` application
3. Click on the `User & Group` menu
4. Click on the `Create` button, then on the `Create user` option.
5. Fill in the details of the new local user _(named **vpn**)_
6. Click on the `Save` button to validate changes

Form :
[![Synology window creating the vpn user: name, description Acces vpn uniquement and an option preventing password changes](/blog/web/20240221_nas_synology_vpn_server_01.png "vpn user - form")](/blog/web/20240221_nas_synology_vpn_server_01.png)

Result :
[![Control Panel, User & Group: the vpn user appears in the list with its description](/blog/web/20240221_nas_synology_vpn_server_02.png "vpn user - result")](/blog/web/20240221_nas_synology_vpn_server_02.png)


# Install the **VPN Server** application

To install the VPN Server application, follow the steps below:
1. Click on `Main menu` (top left of main screen)
2. Click on the `Package Center` application
3. Click on the `All Packages` filter in the menu on the left of the screen
4. Select the `VPN Server` application and click on `Install`

_Note : If the `Package Center` application asks you to install dependencies, click on `Yes`._

To check that the VPN Server application has been installed, follow the steps below:
1. Click on `Main menu` (top left of main screen)
2. Click on the `Package Center` application
3. Click on the `Installed` filter in the menu on the left of the screen
4. You should see the `VPN Server` application with the `Open` option.

[![Synology Package Center filtered on VPN: the VPN Server application is installed, with the Open button](/blog/web/20240221_nas_synology_vpn_server_03.png "VPN Server application installed")](/blog/web/20240221_nas_synology_vpn_server_03.png)


# Install a **Let's Encrypt** certificat

To secure access to the VPN, we're going to set up a **Let's Encrypt** certificate for the VPN Server application:
1. Click on the `Main menu` (top left of main screen)
2. Click on the `Control Panel` application
3. Click on the `Security` menu and click on the `Certificate` tab
4. Click on the `Add` button to add a certificate

[![Control Panel, Security, Certificate tab: the Add button opens the Add a new certificate wizard](/blog/web/20240221_nas_synology_vpn_server_04.png "Certificate - add from the Certificate tab")](/blog/web/20240221_nas_synology_vpn_server_04.png)

5. Fill in the description, select the `Get a certificate from Let's Encrypt`  option and click on the `Next` button

[![Certificate creation wizard: Cert VPN description and the Get a certificate from Let's Encrypt option selected](/blog/web/20240221_nas_synology_vpn_server_05.png "Certificate - choosing Let's Encrypt")](/blog/web/20240221_nas_synology_vpn_server_05.png)

6. Fill in the fields and click on the `Done` button to validate the certificate creation

[![Get a Certificate from Let's Encrypt form: testing.com domain, admin email and vpn.testing.com alternative name](/blog/web/20240221_nas_synology_vpn_server_06.png "Certificate - Let's Encrypt settings")](/blog/web/20240221_nas_synology_vpn_server_06.png)


Result : 
[![Certificate list: default Let's Encrypt certificate valid until 2024-07-13, with vpn.testing.com as alternative name](/blog/web/20240221_nas_synology_vpn_server_07.png "Certificate - result")](/blog/web/20240221_nas_synology_vpn_server_07.png)


# Setting up the **VPN Server** application

We're going to limit ourselves to the **OpenVPN** protocol, which will enable us to access all the services we require by connecting to the VPN access. 
It is also possible to use the [PPTP](https://en.wikipedia.org/wiki/Point-to-Point_Tunneling_Protocol) and [L2TP/IPSec](https://en.wikipedia.org/wiki/Layer_2_Tunneling_Protocol) protocols.

To access the VPN Server application configuration menu : 
1. Click on the `Main menu` (top left of main screen)
2. Click on the `VPN Server` application

[![VPN Server menu: Overview, Connection List, Log, General Settings, Privilege, then PPTP, OpenVPN and L2TP/IPSec](/blog/web/20240221_nas_synology_vpn_server_08.png "VPN Server application menu")](/blog/web/20240221_nas_synology_vpn_server_08.png)

Available options :
- **Overview** : Shows the current status of VPN usage by protocol (number of connections in progress)
- **Connection List** : Provides information on current connections (username, IP address, protocol, uptime)
- **Log** : Log message for connections, disconnections, ...
- **General Settings**: Defines general application behavior and security
- **Privilege**: Manage rights between users and protocols


## Setting up the **Privilege** part

For the local user named **vpn**:
1. Select OpenVPN protocol user rights only
2. Click on the `Apply` button to validate the change

[![VPN Server, Privilege: the vpn user has the OpenVPN permission only, with PPTP and L2TP/IPSec unchecked](/blog/web/20240221_nas_synology_vpn_server_09.png "VPN permissions of the vpn user")](/blog/web/20240221_nas_synology_vpn_server_09.png)


## Setting up the **General Settings** part

For the general configuration : 
1. Set the `Network interface` option to `LAN`.
2. Set `Account type` to `Local users` to use local NAS users.
3. You can enable the `Grant VPN permission to newly added local users` option if required
4. Click on the `Apply` button to validate changes

[![VPN Server, General Settings: LAN network interface, Local users account type and the option to grant VPN permission to new users](/blog/web/20240221_nas_synology_vpn_server_10.png "VPN Server general settings")](/blog/web/20240221_nas_synology_vpn_server_10.png)

To set up additional security for VPN access :
1. Click on the `Set up Auto Block` option to secure VPN access.
2. Check the `Enable auto block` box and fill in the desired values for the number of attempts before blocking _(default 5)_.
3. Check the `Enable DoS protection` box on the `LAN` network interface. 
4. Click on the `Apply` button to validate changes

[![Control Panel, Security, Protection tab: auto block enabled (5 attempts in 5 minutes) and DoS protection on the LAN interface](/blog/web/20240221_nas_synology_vpn_server_11.png "Attack protection")](/blog/web/20240221_nas_synology_vpn_server_11.png)


## Setting up the OpenVPN protocol

To configure access using the OpenVPN protocol :
1. Check the `Enable OpenVPN server` box.
3. Fill in the information
4. Click on the `Apply` button to validate changes and activate VPN access.

[![VPN Server, OpenVPN: server enabled, port 6457 over UDP, AES-256-CBC encryption, RSA-SHA512 authentication and Export Configuration button](/blog/web/20240221_nas_synology_vpn_server_12.png "OpenVPN server configuration")](/blog/web/20240221_nas_synology_vpn_server_12.png)


# Installing and configuring VPN access on the phone (Android)

## Prerequisites: Create the profile file
1. Retrieving the default profile file on your workstation : 
    1. Click on `Main menu` (top left of main screen)
    2. Click on the `VPN Server` application
    3. Click on the `OpenVPN` option
    4. Click on the `Export Configuration` button
2. Modifying the default profile file :
    1. Extract archive `openvpn.zip` containing the file `VPNConfig.ovpn`
    2. Open the `VPNConfig.ovpn` file with a text editor and make the following changes :
        1. Replace the term `YOUR_SERVER_IP` in the `remote YOUR_SERVER_IP 6457` line with the IP address used to access the NAS _(e.g. `vpn.testing.com`)_
        2. Below the line modified in the previous step, add the line `client-cert-not-required` to be able to connect without needing a client-side certificate
        3. Replace the last line `verify-x509-name 'testing.com' name` with the line `verify-x509-name "testing.com" name`
3. Copy the modified `VPNConfig.ovpn` file to the phone



## Installing and configuring VPN access on the phone

1. Install the `OpenVPN Connect` application using **Google Play Store**

[![Google Play page for the OpenVPN Connect app, with the Install button](/blog/web/20240221_nas_synology_vpn_server_13.png "Installing OpenVPN Connect on the phone")](/blog/web/20240221_nas_synology_vpn_server_13.png)

2. Open the application and select the `Upload File` tab for import the created profile file _(prerequisite)_

[![OpenVPN Connect, Import Profile screen: Upload File tab selected and Browse button to pick the .ovpn file](/blog/web/20240221_nas_synology_vpn_server_14.png "Importing the OpenVPN profile")](/blog/web/20240221_nas_synology_vpn_server_14.png)

3. Select the `VPNConfig.ovpn` file
4. click on the `OK` button to validate the import
5. Fill in the necessary information using the **vpn** user and click on the `Connect` button

[![OpenVPN Connect, imported profile: vpn.testing.com name, vpn user, password entered and Connect button](/blog/web/20240221_nas_synology_vpn_server_15.png "Connecting with the imported profile")](/blog/web/20240221_nas_synology_vpn_server_15.png)

Result : 
[![OpenVPN Connect, Profiles screen: Connected status, connection stats, vpn.testing.com server and UDP protocol on port 6457](/blog/web/20240221_nas_synology_vpn_server_16.png "VPN connection established")](/blog/web/20240221_nas_synology_vpn_server_16.png)






