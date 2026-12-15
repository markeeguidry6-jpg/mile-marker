"use strict";
/* ---------- static data ---------- */
const STATES="AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");
const TAGS=["Road talk","Question","Equipment","Parking","Shout-out"];
const ROOMS=[
  {id:"ch19",name:"Channel 19",sub:"Open road talk",mark:"19"},
  {id:"rookie",name:"Rookie Lounge",sub:"No dumb questions",mark:"L"},
  {id:"shop",name:"Shop Talk",sub:"Breakdowns and fixes",mark:"FX"},
  {id:"offduty",name:"Off Duty",sub:"Food, family, everything else",mark:"10"}
];
const ALERT_TYPES=[
  {id:"closed",label:"Road closed",sev:"crit"},{id:"crash",label:"Crash",sev:"crit"},{id:"ice",label:"Ice or snow",sev:"crit"},
  {id:"wind",label:"High wind",sev:"warn"},{id:"fog",label:"Fog or low visibility",sev:"warn"},{id:"flood",label:"Water on road",sev:"warn"},
  {id:"work",label:"Construction backup",sev:"warn"},{id:"debris",label:"Debris in lane",sev:"warn"},
  {id:"scale",label:"Weigh station open",sev:"info"},{id:"parking",label:"Parking full",sev:"info"},{id:"other",label:"Other",sev:"warn"}
];
const CATS=[{id:"parts",label:"Parts"},{id:"tow",label:"Towing"},{id:"roadside",label:"Roadside"},{id:"shower",label:"Showers"},{id:"lodging",label:"Lodging"},{id:"parking",label:"Parking"},{id:"school",label:"CDL school"}];
const DIRECTORY=[
  {c:"parts",n:"FleetPride",d:"Heavy-duty parts distributor with branches across the country, plus service centers in many markets.",u:"https://www.fleetpride.com/"},
  {c:"parts",n:"TruckPro",d:"Heavy-duty parts stores and service shops. Brakes, drivetrain, lighting and trailer parts.",u:"https://www.truckpro.com/"},
  {c:"parts",n:"Rush Truck Centers",d:"Large dealer network for parts, warranty work and service on major truck makes.",u:"https://www.rushtruckcenters.com/"},
  {c:"parts",n:"FinditParts",d:"Online heavy-duty parts catalog. Useful for looking up a part number before you call a counter.",u:"https://www.finditparts.com/"},
  {c:"tow",n:"Truckdown",d:"Directory of heavy tow, mobile repair, tire and trailer service searchable by location.",u:"https://www.truckdown.com/"},
  {c:"tow",n:"NTTS Breakdown",d:"Breakdown directory of towing and repair vendors along your route.",u:"https://www.nttsbreakdown.com/"},
  {c:"tow",n:"FindTruckService",d:"Searchable listings for heavy towing, mobile mechanics and tire service.",u:"https://www.findtruckservice.com/"},
  {c:"roadside",n:"TA Truck Service RoadSquad",d:"Emergency roadside repair and tire service run out of TA and Petro shops, around the clock.",u:"https://www.ta-petro.com/"},
  {c:"roadside",n:"Love's Truck Care and Speedco",d:"Roadside assistance, tires, oil changes and light mechanical work at Love's locations.",u:"https://www.loves.com/"},
  {c:"roadside",n:"Tire maker emergency service",d:"Goodyear and Michelin both run 24 hour commercial tire roadside programs through their dealer networks.",u:"https://www.goodyeartrucktires.com/"},
  {c:"shower",n:"Pilot Flying J",d:"Private showers at most travel centers. Fuel purchases earn shower credits through the rewards app.",u:"https://www.pilotflyingj.com/"},
  {c:"shower",n:"Love's Travel Stops",d:"Private showers at most stops. Shower credits come with fuel through the rewards program.",u:"https://www.loves.com/"},
  {c:"shower",n:"TA and Petro",d:"Showers, laundry and driver lounges, with sit-down restaurants at many sites.",u:"https://www.ta-petro.com/"},
  {c:"shower",n:"Sapp Bros",d:"Travel centers through the Midwest and Mountain West, many along I-80. Showers and shops.",u:"https://www.sappbros.net/"},
  {c:"shower",n:"Iowa 80",d:"Walcott, Iowa at I-80 Exit 284. Bills itself as the world's largest truck stop: showers, barber, dentist, movie theater.",u:"https://iowa80truckstop.com/"},
  {c:"lodging",n:"Little America",d:"Hotel and travel center stops out West, including Flagstaff AZ, Cheyenne WY and Little America WY on I-80.",u:"https://www.littleamerica.com/"},
  {c:"lodging",n:"Motel 6",d:"Budget rooms near many interstates. Truck parking varies by property, so call the front desk first.",u:"https://www.motel6.com/"},
  {c:"lodging",n:"Red Roof",d:"Budget chain with truck parking at some properties. Ask about bobtail versus full rig parking.",u:"https://www.redroof.com/"},
  {c:"parking",n:"State rest areas and TPIMS signs",d:"Several Midwest states post live open-space counts on roadside signs ahead of rest areas. Plan to be parked by late afternoon.",u:"https://www.fhwa.dot.gov/trafficinfo/"},
  {c:"parking",n:"Truck stop reserved parking",d:"The big chains sell reserved spots through their apps. Worth it in the Northeast and near big metros.",u:"https://www.pilotflyingj.com/"}
];
const SCHOOLS=[
  {n:"Roadmaster Drivers School",k:"Private school",w:"Campuses in more than a dozen cities",s:["FL","TX","OH","PA","TN","GA","NC","AZ","CA","MO","IN"],d:"Owned by Werner Enterprises. Around four weeks of full-time training.",u:"https://www.roadmaster.com/"},
  {n:"160 Driving Academy",k:"Private school",w:"Chicago based, locations in many states",s:[],d:"One of the largest school networks in the country. Check the site for the nearest yard.",u:"https://www.160drivingacademy.com/"},
  {n:"Sage Truck Driving Schools",k:"Private school",w:"Campuses in multiple states",s:[],d:"Known for one-on-one time behind the wheel. Often partners with community colleges.",u:"https://www.sageschools.com/"},
  {n:"Community and technical colleges",k:"Public college",w:"Nearly every state",s:[],d:"Usually the lowest cost and eligible for financial aid, WIOA grants and GI Bill benefits. Fox Valley Technical College in Appleton, WI is a well-known example.",u:"https://tpr.fmcsa.dot.gov/"},
  {n:"Prime Inc.",k:"Carrier paid training",w:"Springfield, MO",s:["MO","UT","PA"],d:"Get your permit, then train on the road with an instructor. Contract commitment applies.",u:"https://www.primeinc.com/"},
  {n:"Roehl Transport",k:"Carrier paid training",w:"Marshfield, WI",s:["WI"],d:"Get Your CDL program hires you as an employee and pays you while you train.",u:"https://www.roehl.jobs/"},
  {n:"CRST",k:"Carrier paid training",w:"Cedar Rapids, IA",s:["IA"],d:"Sponsored training that leads into team driving. Read the contract length and payback terms.",u:"https://www.crst.com/"},
  {n:"Stevens Transport",k:"Carrier paid training",w:"Dallas, TX",s:["TX"],d:"Refrigerated carrier that sponsors new drivers through partner schools.",u:"https://www.stevenstransport.com/"},
  {n:"C.R. England",k:"Carrier paid training",w:"Salt Lake City, UT",s:["UT"],d:"Runs Premier Truck Driving Schools for new drivers headed into its fleet.",u:"https://www.crengland.com/"},
  {n:"Swift Transportation",k:"Carrier paid training",w:"Phoenix, AZ",s:["AZ"],d:"Swift Academy sites train new drivers for the largest truckload fleet in the country.",u:"https://www.swifttrans.com/"},
  {n:"Schneider",k:"Tuition reimbursement",w:"Green Bay, WI",s:["WI"],d:"Pays back tuition in monthly installments for graduates of approved schools who hire on.",u:"https://schneiderjobs.com/"}
];
const TIPS=[
  {h:"Before you move",t:["Do a real pre-trip every day: tires, lights, brakes, fifth wheel, leaks. Fifteen minutes beats a roadside inspection.","Tug test after every hook. Look at the jaws with a flashlight, not just the release handle.","Know your height. Most trailers are 13 ft 6 in. Read every bridge sign yourself and don't trust a car GPS.","Check your tandems and weights before you leave the shipper. 80,000 lb gross, 12,000 steer, 34,000 on each tandem group."]},
  {h:"Backing",t:["G.O.A.L. Get out and look. Nobody ever hit anything while standing behind the trailer looking.","Go slow. If it feels wrong, stop, pull up and start over. Pull-ups are free.","Back from the driver side whenever you can so you can see the trailer.","Ignore the audience. Every driver watching did the same thing their first year."]},
  {h:"Hours and trip planning",t:["Know the basics cold: 11 hours driving, inside a 14 hour window, after 10 hours off. 30 minute break after 8 hours of driving. 70 hours in 8 days.","Plan your parking before you start, with a backup. Lots fill by late afternoon, earlier in the Northeast.","Leave a cushion. Shippers run late, scales back up, weather happens.","Write down the receiver's hours and whether they allow overnight parking."]},
  {h:"On the road",t:["Leave seven seconds or more of following distance. Double it in rain, more on snow.","Chain laws are real in the mountain states. Carry chains in season and know how to hang them before you need to.","Empty trailers and high wind don't mix. If the trailer is walking, park it.","On a downgrade pick your gear at the top. Slow, light, steady braking. The runaway ramp is there to be used."]},
  {h:"Money and paperwork",t:["Read any training contract or lease before signing. Lease-purchase deals rarely favor the rookie.","Keep every receipt and learn how per diem works at tax time.","Never pay someone up front for a job, a load or a parking spot you found online.","Protect your record. Your MVR, PSP and DAC reports follow you to every job."]},
  {h:"Taking care of yourself",t:["Sleep is safety equipment. If you're tired, park. No load is worth it.","Walk a few laps of the lot at every stop. Pack real food and water in the truck.","Lock up, park in lit areas, and don't talk about your load on the radio or online.","Call home. The road is easier when somebody knows where you are."]}
];

